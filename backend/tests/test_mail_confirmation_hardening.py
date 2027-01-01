"""Mail confirmation next to the join checks, and the cases a hostile or unlucky
caller produces: closed registration, malformed addresses, races on confirming."""

import uuid

import aiosmtplib
import pytest
from sqlalchemy import select

from cobs.auth.jwt import hash_password
from cobs.logic import mail as mail_module
from cobs.logic.mail import MailAccount, Message
from cobs.logic.mail_text import confirmation_parts, render_completion
from cobs.logic.players import REGISTRATION_CLOSED
from cobs.models.pending import PendingSignup
from cobs.models.tournament import SignupAnswer, Tournament, TournamentPlayer, TournamentStatus
from cobs.models.user import User
from cobs.config import settings
from tests.casual_helpers import admin_headers
from tests.conftest import PW, TestSession
from tests.mail_helpers import fake_mail, make_mail_tournament, staged


async def _set(tid: str, **values) -> None:
    async with TestSession() as session:
        tournament = await session.get(Tournament, uuid.UUID(tid))
        for name, value in values.items():
            setattr(tournament, name, value)
        await session.commit()


async def _pending_count() -> int:
    async with TestSession() as session:
        return len((await session.execute(select(PendingSignup))).scalars().all())


ACCOUNT = {"username": "Anna", "password": PW, "first_name": "A", "last_name": "B"}


async def _answers_for_link(client, token: str) -> list[dict]:
    info = await client.get(f"/join-links/{token}")
    assert info.status_code == 200, info.text
    return [
        {"question_id": question["id"], "text": "x"}
        for question in info.json()["signup_questions"]
        if question["system_key"] != "email"
    ]


async def test_player_of_the_tournament_joins_again_without_confirming(client, monkeypatch):
    """The join pages send a player straight to the join, without a mail address."""
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    # Anna joined before the flow was switched on: never confirmed.
    await _set(tid, signup_flow_enabled=False)
    first = await client.post("/tournaments/join", json={"join_code": code, **ACCOUNT})
    assert first.status_code == 200, first.text
    anna = {"Authorization": f"Bearer {first.json()['access_token']}"}
    await _set(tid, signup_flow_enabled=True)

    r = await client.post("/tournaments/join", json={"join_code": code, **ACCOUNT})
    assert r.status_code == 200 and "access_token" in r.json(), r.text
    r = await client.post(f"/join-links/{token}/account", json=ACCOUNT)
    assert r.status_code == 200 and "access_token" in r.json(), r.text
    r = await client.post("/tournaments/join-by-code", headers=anna, json={"join_code": code})
    assert r.status_code == 200 and r.json()["tournament_id"] == tid, r.text
    r = await client.post(f"/join-links/{token}/me", headers=anna, json={})
    assert r.status_code == 200 and r.json()["tournament_id"] == tid, r.text

    assert mail["confirmations"] == []
    assert await _pending_count() == 0


async def test_wrong_password_is_401_whatever_the_address(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    assert (await client.post("/auth/register", json=ACCOUNT)).status_code == 201
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]

    for email in ("anna@example.com", "guess@example.com", None):
        body = {**ACCOUNT, "password": "wrong-password-1", "email": email}
        r = await client.post("/tournaments/join", json={"join_code": code, **body})
        assert (r.status_code, r.json()["detail"]) == (401, "Invalid password")
        r = await client.post(f"/join-links/{token}/account", json=body)
        assert (r.status_code, r.json()["detail"]) == (401, "Invalid password")
    assert mail["confirmations"] == []


async def test_closed_registration_stages_nothing(client, monkeypatch):
    """Confirming needs an open registration: no mail whose link cannot work."""
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    await _set(tid, status=TournamentStatus.DRAFTING)

    body = {**ACCOUNT, "email": "anna@example.com"}
    r = await client.post("/tournaments/join", json={"join_code": code, **body})
    assert (r.status_code, r.json()["detail"]) == (400, REGISTRATION_CLOSED)
    r = await client.post(f"/join-links/{token}/account", json=body)
    assert (r.status_code, r.json()["detail"]) == (400, REGISTRATION_CLOSED)
    assert mail["confirmations"] == []
    assert await _pending_count() == 0


@pytest.mark.parametrize("address", [
    "a@x.de, b@y.de",
    "a@x.de;b@y.de",
    "Anna <a@x.de>",
    "foo@",
    "a@x.de\nBcc: z@z.de",
    "x" * 250 + "@x.de",
    "",
])
async def test_only_one_plausible_address_is_staged(client, monkeypatch, address):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)

    r = await client.post(f"/join-links/{token}/account", json={**ACCOUNT, "email": address})

    assert r.status_code == 422, r.text
    assert r.json()["detail"].startswith("email:")
    assert mail["confirmations"] == []
    assert await _pending_count() == 0


async def test_checkbox_answers_survive_staging_and_changed_questions(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    saved = await client.put(f"/tournaments/{tid}/signup-questions", headers=ah, json={"questions": [
        {"kind": "checkboxes", "text_de": "Essen", "text_en": "Food", "required": True,
         "options": [{"de": "Vegan", "en": "Vegan"}, {"de": "Alles", "en": "Anything"}]},
        {"kind": "text", "text_de": "Buffet", "text_en": "Buffet", "required": False},
    ]})
    assert saved.status_code == 200, saved.text
    saved_questions = saved.json()
    amount = next(question for question in saved_questions if question["system_key"] == "amount")
    food, buffet = (
        question["id"] for question in saved_questions if question["system_key"] is None
    )

    r = await client.post(f"/join-links/{token}/account", json={
        **ACCOUNT, "email": "anna@example.com",
        "answers": [{"question_id": amount["id"], "text": "x"},
                    {"question_id": food, "text": "", "options": [1]},
                    {"question_id": buffet, "text": "Salat"}]})
    assert r.status_code == 202, r.text
    # The organizer drops a question and adds a required one while the mail is under way.
    changed = await client.put(f"/tournaments/{tid}/signup-questions", headers=ah, json={
        "delete_answered": True,
        "questions": [
            {"id": food, "kind": "checkboxes", "text_de": "Essen", "text_en": "Food", "required": True,
             "options": [{"de": "Vegan", "en": "Vegan"}, {"de": "Alles", "en": "Anything"}]},
            {"kind": "text", "text_de": "Neu und Pflicht", "text_en": "New and required", "required": True},
        ]})
    assert changed.status_code == 200, changed.text

    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")

    assert r.status_code == 200, r.text
    async with TestSession() as session:
        answers = (await session.execute(select(SignupAnswer))).scalars().all()
    assert {(str(answer.question_id), answer.text) for answer in answers} == {
        (amount["id"], "x"),
        (food, "Anything"),
    }


async def test_required_checkbox_is_checked_when_staging(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    saved = await client.put(f"/tournaments/{tid}/signup-questions", headers=ah, json={"questions": [
        {"kind": "checkboxes", "text_de": "Essen", "text_en": "Food", "required": True,
         "options": [{"de": "Vegan", "en": "Vegan"}]},
    ]})
    food = saved.json()[0]["id"]

    for answers in ([], [{"question_id": food, "text": "Vegan"}],
                    [{"question_id": food, "text": "", "options": [7]}]):
        r = await client.post(f"/join-links/{token}/account", json={
            **ACCOUNT, "email": "anna@example.com", "answers": answers})
        assert r.status_code == 422, r.text
    assert mail["confirmations"] == []


async def test_confirming_a_name_that_became_an_account_is_409_and_frees_it(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    assert (await client.post("/auth/register", json=ACCOUNT)).status_code == 201

    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")

    assert r.status_code == 409, r.text
    assert await _pending_count() == 0
    async with TestSession() as session:
        assert (await session.execute(select(TournamentPlayer))).scalars().all() == []
    # The owner of the account signs up again with its password.
    again = await staged(client, tid, token)
    assert again["email"] == "anna@example.com"


async def test_link_dies_with_a_password_change(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    assert (await client.post("/auth/register", json=ACCOUNT)).status_code == 201
    await staged(client, tid, token, email="intruder@example.com")
    async with TestSession() as session:
        user = await session.scalar(select(User).where(User.username == "Anna"))
        user.password_hash = hash_password("a-new-password-1")
        await session.commit()

    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")

    assert r.status_code == 404, r.text
    assert await _pending_count() == 0
    async with TestSession() as session:
        user = await session.scalar(select(User).where(User.username == "Anna"))
        assert user.email is None and user.email_confirmed_at is None


async def test_second_click_on_a_used_link_is_404(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]

    assert (await client.post(f"/signup-confirmations/{link}")).status_code == 200
    assert (await client.post(f"/signup-confirmations/{link}")).status_code == 404
    assert [sent["to"] for sent in mail["completions"]] == ["anna@example.com"]


async def test_token_with_other_alphabets_is_404(client):
    r = await client.post(f"/signup-confirmations/{uuid.uuid4()}.ä")
    assert r.status_code == 404


async def test_failed_completion_mail_keeps_the_player(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)

    async def explode(*args, **kwargs):
        raise RuntimeError("smtp down")

    monkeypatch.setattr(mail_module, "send_completion", explode)
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")

    assert r.status_code == 200, r.text
    async with TestSession() as session:
        assert len((await session.execute(select(TournamentPlayer))).scalars().all()) == 1


def _capture_send(monkeypatch) -> list[dict]:
    sent: list[dict] = []

    async def send(message, **kwargs):
        sent.append({"message": message, **kwargs})

    monkeypatch.setattr(aiosmtplib, "send", send)
    return sent


MESSAGE = Message(to="anna@example.com", subject="Betreff", text="Text", html="<p>Text</p>")


async def test_send_names_one_recipient_and_a_timeout(monkeypatch):
    sent = _capture_send(monkeypatch)

    await mail_module._send(MailAccount("smtp.example.com", 587, "club@example.com", "pw"), MESSAGE)

    assert sent[0]["recipients"] == ["anna@example.com"]
    assert sent[0]["timeout"] == mail_module.SEND_TIMEOUT_SECONDS
    assert sent[0]["message"]["From"] == "club@example.com"
    assert sent[0]["message"]["Date"]
    assert sent[0]["message"]["Message-ID"].endswith("@example.com>")


@pytest.mark.parametrize("port,password,use_tls,start_tls", [
    (465, "pw", True, None),
    # The password never goes to a server that offers no encryption.
    (587, "pw", False, True),
    (25, "pw", False, True),
    # No login, nothing to protect: a local Mailpit stays usable.
    (1025, None, False, None),
])
async def test_send_encrypts_whenever_it_logs_in(monkeypatch, port, password, use_tls, start_tls):
    sent = _capture_send(monkeypatch)

    await mail_module._send(MailAccount("smtp.example.com", port, "club@example.com", password), MESSAGE)

    assert (sent[0]["use_tls"], sent[0]["start_tls"]) == (use_tls, start_tls)


async def test_send_failure_is_a_runtime_error_without_the_address_in_the_log(monkeypatch, caplog):
    async def send(message, **kwargs):
        raise aiosmtplib.SMTPRecipientsRefused([])

    monkeypatch.setattr(aiosmtplib, "send", send)

    with caplog.at_level("WARNING"), pytest.raises(RuntimeError):
        await mail_module._send(MailAccount("smtp.example.com", 587, "club@example.com", "pw"), MESSAGE)

    assert "smtp.example.com:587" in caplog.text
    assert "anna@example.com" not in caplog.text


async def test_rotated_secret_key_is_a_mail_failure_not_a_crash(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    monkeypatch.setattr(settings, "secret_key", "another-key")

    r = await client.post(
        f"/join-links/{token}/account",
        json={
            **ACCOUNT,
            "email": "anna@example.com",
            "answers": await _answers_for_link(client, token),
        },
    )

    assert r.status_code == 502, r.text
    assert await _pending_count() == 0


def test_html_part_escapes_names_the_text_part_keeps_them():
    name = "<a href=//evil.example>Zahlung</a>"
    for text, html in (
        confirmation_parts("Cube <Open> & Co", name, "https://cobs.example/confirm/a.b", "29.12.2026, 18:04"),
        render_completion(
            "{event} - {name}", "Hallo {name} bei {event}",
            name=name, event="Cube <Open> & Co", amount="1", deadline="d",
        )[1:],
    ):
        assert "<a href=//evil.example>" not in html
        assert "&lt;a href=//evil.example&gt;Zahlung&lt;/a&gt;" in html
        assert "Cube &lt;Open&gt; &amp; Co" in html
        assert name in text and "Cube <Open> & Co" in text
