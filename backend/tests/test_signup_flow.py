import uuid
from datetime import datetime, timedelta, timezone

from httpx import AsyncClient
from sqlalchemy import select

from cobs.logic import mail as mail_module
from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    DEFAULT_COMPLETION_SUBJECT,
    PAYMENT_DETAILS_MARKER,
    format_deadline,
)
from cobs.logic.signup_questions import all_questions, ensure_locked_questions
from cobs.models.area import Area
from cobs.models.tournament import (
    SignupQuestion,
    Tournament,
    TournamentPlayer,
)
from cobs.models.user import User
from tests.casual_helpers import admin_headers, make_cube
from tests.conftest import PW, TestSession
from tests.mail_helpers import fake_mail, make_mail_tournament


async def test_signup_flow_columns(db_session):
    t = Tournament.__table__.c
    q = SignupQuestion.__table__.c
    assert t.signup_flow_enabled.default.arg is False
    assert t.signup_flow_enabled.nullable is False
    assert t.completion_subject.nullable and t.completion_body.nullable
    for dropped in (
        "require_email",
        "payment_enabled",
        "payment_info_de",
        "payment_info_en",
    ):
        assert dropped not in t
    assert q.system_key.nullable
    assert any(
        c.name == "uq_signup_question_system_key"
        for c in SignupQuestion.__table__.constraints
    )


def _question(
    text_de: str = "Frage",
    text_en: str = "Question",
    *,
    kind: str = "text",
    required: bool = True,
    help_de: str = "",
    help_en: str = "",
    options: list[dict] | None = None,
) -> dict:
    return {
        "kind": kind,
        "text_de": text_de,
        "text_en": text_en,
        "help_de": help_de,
        "help_en": help_en,
        "required": required,
        "options": options or [],
    }


async def test_ensure_locked_questions_creates_defaults_and_orders_top(db_session):
    area = Area(name="Locked Area")
    db_session.add(area)
    await db_session.flush()
    tournament = Tournament(
        name="Locked Event",
        join_code=uuid.uuid4().hex[:8].upper(),
        area_id=area.id,
        signup_flow_enabled=True,
    )
    db_session.add(tournament)
    await db_session.flush()
    db_session.add_all(
        [
            SignupQuestion(
                tournament_id=tournament.id,
                position=0,
                text_de="Erste",
                text_en="First",
            ),
            SignupQuestion(
                tournament_id=tournament.id,
                position=1,
                text_de="Zweite",
                text_en="Second",
            ),
        ]
    )
    await db_session.flush()

    await ensure_locked_questions(db_session, tournament)
    qs = await all_questions(db_session, tournament.id)

    assert [(q.system_key, q.position, q.required, q.kind) for q in qs[:2]] == [
        ("email", 0, True, "email"),
        ("amount", 1, True, "text"),
    ]
    assert qs[0].text_de == "Mailadresse" and qs[0].text_en == "Mail address"
    assert qs[0].help_de == (
        "Darüber erreicht dich die Turnierleitung. "
        "Änderungen hier brauchen eine neue Bestätigung."
    )
    assert qs[0].help_en == (
        "The organizers reach you with this. Changing it needs a new confirmation."
    )
    assert qs[0].options == []
    assert qs[1].text_de == "Beitrag" and qs[1].text_en == "Contribution"
    assert qs[1].help_de == "" and qs[1].help_en == ""
    assert qs[1].options == []
    assert [q.position for q in qs] == [0, 1, 2, 3]
    assert [q.text_de for q in qs[2:]] == ["Erste", "Zweite"]


async def test_locked_questions_survive_save_and_stay_top(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    cube = await make_cube(client, ah, "Locked Cube")
    resp = await client.post(
        "/tournaments",
        json={"name": "Locked Event", "cube_ids": [cube]},
        headers=ah,
    )
    assert resp.status_code == 201, resp.text
    tid = resp.json()["id"]
    tournament = await db_session.get(Tournament, uuid.UUID(tid))
    tournament.signup_flow_enabled = True
    await ensure_locked_questions(db_session, tournament)
    await db_session.commit()

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [_question("Frage", "Question")]},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    questions = detail.json()["signup_questions"]
    assert [
        (q["system_key"], q["text_de"], q["kind"], q["required"])
        for q in questions
    ] == [
        ("email", "Mailadresse", "email", True),
        ("amount", "Beitrag", "text", True),
        (None, "Frage", "text", True),
    ]

    email, amount, regular = questions
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {**_question("Frage", "Question"), "id": regular["id"]},
                {
                    **_question(
                        "Neue Mail",
                        "New mail",
                        kind="checkboxes",
                        required=False,
                        help_de="Hilfe",
                        help_en="Help",
                        options=[{"de": "Ja", "en": "Yes"}],
                    ),
                    "id": email["id"],
                },
            ]
        },
        headers=ah,
    )
    assert resp.status_code == 200, resp.text

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    questions = detail.json()["signup_questions"]
    assert [
        (
            q["id"],
            q["system_key"],
            q["text_de"],
            q["text_en"],
            q["help_de"],
            q["help_en"],
            q["kind"],
            q["required"],
            q["options"],
        )
        for q in questions
    ] == [
        (
            email["id"],
            "email",
            "Neue Mail",
            "New mail",
            "Hilfe",
            "Help",
            "email",
            True,
            [],
        ),
        (
            amount["id"],
            "amount",
            "Beitrag",
            "Contribution",
            "",
            "",
            "text",
            True,
            [],
        ),
        (
            regular["id"],
            None,
            "Frage",
            "Question",
            "",
            "",
            "text",
            True,
            [],
        ),
    ]

    blank = {**_question(" ", "", kind="text"), "id": email["id"]}
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [blank]},
        headers=ah,
    )
    assert resp.status_code == 422
    detail = await client.get(f"/tournaments/{tid}")
    assert detail.json()["signup_questions"][0]["text_de"] == "Neue Mail"


MAIL_ACCOUNT = {
    "mail_address": "username@example.com",
    "mail_host": "smtp.example.com",
    "mail_port": 465,
    "password": "app-pw",
}
VALID_BODY = DEFAULT_COMPLETION_BODY.replace(PAYMENT_DETAILS_MARKER, "Bank: Test")


def _settings_body(**overrides) -> dict:
    body = {
        "enabled": True,
        **MAIL_ACCOUNT,
        "confirm_expiry_hours": 48,
        "capacity": None,
        "payment_deadline_days": 7,
        "subject": DEFAULT_COMPLETION_SUBJECT,
        "body": VALID_BODY,
    }
    body.update(overrides)
    return body


async def _tournament(client: AsyncClient, ah: dict, name: str = "Signup Flow") -> dict:
    cube = await make_cube(client, ah, f"{name} Cube")
    resp = await client.post(
        "/tournaments", json={"name": name, "cube_ids": [cube]}, headers=ah
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_enable_requires_mail_deadline_and_template(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    url = f"/tournaments/{tid}/signup-settings"

    cases = [
        ({"enabled": True}, "signup_flow_enabled: erst Mailkonto einrichten"),
        (
            {
                "enabled": True,
                **MAIL_ACCOUNT,
            },
            "signup_flow_enabled: erst Zahlungsfrist setzen",
        ),
        (
            _settings_body(subject="   ", body="  "),
            "signup_flow_enabled: erst Bestätigungsmail setzen",
        ),
    ]
    for body, detail in cases:
        resp = await client.put(url, json=body, headers=ah)
        assert resp.status_code == 422, resp.text
        assert resp.json()["detail"] == detail

    resp = await client.get(url, headers=ah)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "enabled": False,
        "mail_address": None,
        "mail_host": None,
        "mail_port": None,
        "password_set": False,
        "confirm_expiry_hours": 48,
        "capacity": None,
        "payment_deadline_days": None,
        "subject": DEFAULT_COMPLETION_SUBJECT,
        "body": DEFAULT_COMPLETION_BODY,
    }
    stored = await db_session.get(Tournament, uuid.UUID(tid))
    assert stored.signup_flow_enabled is False
    assert stored.mail_host is None and stored.mail_username is None
    assert stored.mail_port is None and stored.mail_password_enc is None
    assert stored.payment_deadline_days is None
    assert stored.completion_subject is None and stored.completion_body is None
    assert await all_questions(db_session, uuid.UUID(tid)) == []


async def test_enable_rejects_payment_details_marker_without_storing(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    url = f"/tournaments/{tid}/signup-settings"

    cases = [
        _settings_body(subject="{payment_details} - Anmeldung", body="Bank: Test"),
        _settings_body(body="Zahlung an {payment_details}"),
        _settings_body(subject=DEFAULT_COMPLETION_SUBJECT),
    ]
    cases[-1].pop("body")
    for body in cases:
        resp = await client.put(url, json=body, headers=ah)
        assert resp.status_code == 422, resp.text
        assert resp.json()["detail"] == (
            "{payment_details}: durch echte Zahlungsdaten ersetzen"
        )

    resp = await client.get(url, headers=ah)
    assert resp.status_code == 200, resp.text
    settings = resp.json()
    assert settings["enabled"] is False
    assert settings["password_set"] is False
    assert settings["mail_address"] is None and settings["mail_host"] is None
    assert settings["subject"] == DEFAULT_COMPLETION_SUBJECT
    assert settings["body"] == DEFAULT_COMPLETION_BODY
    stored = await db_session.get(Tournament, uuid.UUID(tid))
    assert stored.signup_flow_enabled is False
    assert stored.completion_subject is None and stored.completion_body is None
    assert stored.mail_host is None and stored.mail_password_enc is None
    assert await all_questions(db_session, uuid.UUID(tid)) == []


async def test_enable_stores_settings_and_locked_questions(
    client: AsyncClient
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    url = f"/tournaments/{tid}/signup-settings"
    payload = _settings_body(confirm_expiry_hours=24, capacity=16)

    resp = await client.put(url, json=payload, headers=ah)
    assert resp.status_code == 200, resp.text
    expected = {
        "enabled": True,
        "mail_address": "username@example.com",
        "mail_host": "smtp.example.com",
        "mail_port": 465,
        "password_set": True,
        "confirm_expiry_hours": 24,
        "capacity": 16,
        "payment_deadline_days": 7,
        "subject": DEFAULT_COMPLETION_SUBJECT,
        "body": VALID_BODY,
    }
    assert resp.json() == expected
    assert "app-pw" not in resp.text

    resp = await client.get(url, headers=ah)
    assert resp.status_code == 200, resp.text
    assert resp.json() == expected
    assert "app-pw" not in resp.text

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    data = detail.json()
    assert data["signup_flow_enabled"] is True
    assert [
        (q["system_key"], q["kind"], q["required"])
        for q in data["signup_questions"]
    ] == [("email", "email", True), ("amount", "text", True)]


async def test_disable_only_flips_flag_and_keeps_values(
    client: AsyncClient
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    url = f"/tournaments/{tid}/signup-settings"
    q_resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [_question("Frage", "Question")]},
        headers=ah,
    )
    assert q_resp.status_code == 200, q_resp.text
    body = "Zahlung an Bank: Test"
    payload = _settings_body(
        confirm_expiry_hours=12,
        capacity=10,
        subject="Mein Betreff",
        body=body,
    )
    resp = await client.put(url, json=payload, headers=ah)
    assert resp.status_code == 200, resp.text
    before = resp.json()
    questions_before = (await client.get(f"/tournaments/{tid}")).json()["signup_questions"]
    assert [q["system_key"] for q in questions_before] == ["email", "amount", None]

    resp = await client.put(
        url,
        json={"enabled": False, "subject": "geändert"},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {**before, "enabled": False}

    resp = await client.get(url, headers=ah)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {**before, "enabled": False}

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    data = detail.json()
    assert data["signup_flow_enabled"] is False
    assert data["signup_questions"] == questions_before

    join_questions = await client.get(
        "/tournaments/join-questions",
        params={"join_code": tournament["join_code"]},
    )
    assert join_questions.status_code == 200, join_questions.text
    assert join_questions.json() == {"questions": [], "email_required": False}

    token = (
        await client.get(f"/tournaments/{tid}/join-link", headers=ah)
    ).json()["join_token"]
    info = await client.get(f"/join-links/{token}")
    assert info.status_code == 200, info.text
    assert info.json()["signup_questions"] == []
    assert info.json()["email_required"] is False


async def test_enable_preserves_mail_password_rules(
    client: AsyncClient
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    url = f"/tournaments/{tid}/signup-settings"

    no_password = _settings_body()
    no_password.pop("password")
    resp = await client.put(url, json=no_password, headers=ah)
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"] == "password: Passwort erforderlich"
    assert (await client.get(url, headers=ah)).json()["password_set"] is False

    resp = await client.put(url, json=_settings_body(), headers=ah)
    assert resp.status_code == 200, resp.text
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        enc = stored.mail_password_enc
    assert enc is not None and enc != "app-pw"

    resp = await client.put(url, json=no_password, headers=ah)
    assert resp.status_code == 200, resp.text
    assert resp.json()["password_set"] is True
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_password_enc == enc

    moved_detail = (
        "password: Bitte das Passwort neu eingeben, wenn sich Adresse, Host oder Port ändern"
    )
    for change in (
        {"mail_host": "smtp.example.org"},
        {"mail_address": "other@example.com"},
    ):
        resp = await client.put(
            url, json={**no_password, **change}, headers=ah
        )
        assert resp.status_code == 422, resp.text
        assert resp.json()["detail"] == moved_detail
        settings = (await client.get(url, headers=ah)).json()
        assert settings["enabled"] is True
        assert settings["mail_address"] == "username@example.com"
        assert settings["mail_host"] == "smtp.example.com"
        assert settings["password_set"] is True
        async with TestSession() as session:
            stored = await session.get(Tournament, uuid.UUID(tid))
            assert stored.mail_password_enc == enc


async def _confirmed_account(
    client: AsyncClient,
    db_session,
    username: str,
    email: str,
) -> None:
    reg = await client.post(
        "/auth/register",
        json={
            "username": username,
            "password": PW,
            "first_name": "A",
            "last_name": "B",
        },
    )
    assert reg.status_code == 201, reg.text
    user = await db_session.scalar(select(User).where(User.username == username))
    user.email = email
    user.email_confirmed_at = datetime.now(timezone.utc)
    await db_session.commit()


async def _amount_question(client: AsyncClient, token: str) -> str:
    info = await client.get(f"/join-links/{token}")
    assert info.status_code == 200, info.text
    return next(
        question["id"]
        for question in info.json()["signup_questions"]
        if question["system_key"] == "amount"
    )


async def test_instant_join_sends_completion_with_amount_and_deadline(
    client, db_session, monkeypatch
):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    amount_id = await _amount_question(client, token)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]

    r = await client.post(
        "/tournaments/join",
        json={
            "join_code": code,
            "username": "Clara",
            "password": PW,
            "first_name": "C",
            "last_name": "D",
            "email": "clara@example.com",
            "answers": [{"question_id": amount_id, "text": "25 €"}],
        },
    )
    assert r.status_code == 200, r.text

    assert len(mail["completions"]) == 1
    sent = mail["completions"][0]
    assert sent["to"] == "clara@example.com"
    assert sent["username"] == "Clara"
    assert sent["amount"] == "25 €"
    tp = await db_session.scalar(
        select(TournamentPlayer).where(
            TournamentPlayer.tournament_id == uuid.UUID(tid)
        )
    )
    expected = tp.confirmed_at + timedelta(days=7)
    assert abs((sent["pay_deadline"] - expected).total_seconds()) < 60


async def test_existing_player_rejoin_sends_no_completion(
    client, db_session, monkeypatch
):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    amount_id = await _amount_question(client, token)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    payload = {
        "join_code": code,
        "username": "Clara",
        "password": PW,
        "first_name": "C",
        "last_name": "D",
        "email": "clara@example.com",
        "answers": [{"question_id": amount_id, "text": "25 €"}],
    }
    first = await client.post("/tournaments/join", json=payload)
    assert first.status_code == 200, first.text
    assert len(mail["completions"]) == 1

    second = await client.post("/tournaments/join", json=payload)
    assert second.status_code == 200, second.text
    assert len(mail["completions"]) == 1


async def test_flag_off_join_sends_no_mail(client, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah, enabled=False)
    mail = fake_mail(monkeypatch)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]

    r = await client.post(
        "/tournaments/join",
        json={
            "join_code": code,
            "username": "Legacy",
            "password": PW,
            "first_name": "L",
            "last_name": "P",
        },
    )
    assert r.status_code == 200, r.text
    assert mail["completions"] == []


async def test_confirm_signup_sends_template_mail_with_amount(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    sent_messages = []
    calls = {"confirmations": [], "completions": []}
    original_send_completion = mail_module.send_completion

    async def send_confirmation_stub(tournament, *, to, username, token, expires_at):
        calls["confirmations"].append(
            {"to": to, "username": username, "token": token, "expires_at": expires_at}
        )

    async def recording_send_completion(
        tournament, *, to, username, amount, pay_deadline
    ):
        calls["completions"].append(
            {
                "to": to,
                "username": username,
                "amount": amount,
                "pay_deadline": pay_deadline,
            }
        )
        await original_send_completion(
            tournament,
            to=to,
            username=username,
            amount=amount,
            pay_deadline=pay_deadline,
        )

    async def capture_send(account, message):
        sent_messages.append(message)

    monkeypatch.setattr(mail_module, "send_confirmation", send_confirmation_stub)
    monkeypatch.setattr(mail_module, "send_completion", recording_send_completion)
    monkeypatch.setattr(mail_module, "_send", capture_send)

    amount_id = await _amount_question(client, token)
    r = await client.post(
        f"/join-links/{token}/account",
        json={
            "username": "Anna",
            "password": PW,
            "first_name": "A",
            "last_name": "B",
            "email": "anna@example.com",
            "answers": [{"question_id": amount_id, "text": "25 €"}],
        },
    )
    assert r.status_code == 202, r.text
    link = calls["confirmations"][-1]["token"]

    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 200, r.text

    assert len(calls["completions"]) == 1
    sent = calls["completions"][0]
    assert sent["to"] == "anna@example.com"
    assert sent["username"] == "Anna"
    assert sent["amount"] == "25 €"
    tp = await db_session.scalar(
        select(TournamentPlayer).where(
            TournamentPlayer.tournament_id == uuid.UUID(tid)
        )
    )
    expected = tp.confirmed_at + timedelta(days=7)
    assert abs((sent["pay_deadline"] - expected).total_seconds()) < 60

    assert len(sent_messages) == 1
    message = sent_messages[0]
    assert message.subject == "Mail Tournament - Anmeldung vollständig"
    assert "25 €" in message.text
    assert "Bank: Test" in message.text
    assert format_deadline(sent["pay_deadline"]) in message.text
    assert "25 €" in message.html
