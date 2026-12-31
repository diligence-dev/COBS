from datetime import datetime, timezone

from httpx import AsyncClient
from sqlalchemy import select

from cobs.models.user import User
from tests.casual_helpers import admin_headers
from tests.conftest import NAMES, PW, TestSession
from tests.mail_helpers import fake_mail, make_mail_tournament, staged
from tests.test_signup_flow import _amount_question


async def _confirmed_account(
    client: AsyncClient,
    db_session,
    username: str,
    email: str,
) -> None:
    reg = await client.post(
        "/auth/register",
        json={"username": username, "password": PW, **NAMES},
    )
    assert reg.status_code == 201, reg.text
    user = await db_session.scalar(select(User).where(User.username == username))
    user.email = email
    user.email_confirmed_at = datetime.now(timezone.utc)
    await db_session.commit()


async def _unconfirmed_account(
    client: AsyncClient,
    db_session,
    username: str,
    email: str,
) -> None:
    reg = await client.post(
        "/auth/register",
        json={"username": username, "password": PW, **NAMES},
    )
    assert reg.status_code == 201, reg.text
    user = await db_session.scalar(select(User).where(User.username == username))
    user.email = email
    await db_session.commit()


async def _confirmed_bearer(client: AsyncClient, username: str) -> dict:
    reg = await client.post(
        "/auth/register",
        json={"username": username, "password": PW, **NAMES},
    )
    assert reg.status_code == 201, reg.text
    async with TestSession() as session:
        user = await session.scalar(select(User).where(User.username == username))
        user.email = f"{username.lower()}@example.com"
        user.email_confirmed_at = datetime.now(timezone.utc)
        await session.commit()
    login = await client.post(
        "/auth/login", json={"username": username, "password": PW}
    )
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


async def test_amount_prefill_defaults_and_saves_only_on_amount_question(
    client: AsyncClient,
):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)

    detail = (await client.get(f"/tournaments/{tid}")).json()
    locked = {q["system_key"]: q for q in detail["signup_questions"][:2]}
    assert locked["amount"]["prefill"] == "25€"
    assert locked["email"]["prefill"] is None

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {**locked["amount"], "prefill": "  30 €  "},
                {
                    "kind": "text",
                    "text_de": "Frage",
                    "text_en": "Question",
                    "help_de": "",
                    "help_en": "",
                    "required": True,
                    "options": [],
                    "prefill": "darf nicht gespeichert werden",
                },
            ]
        },
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    questions = {q.get("system_key"): q for q in resp.json()}
    assert questions["amount"]["prefill"] == "30 €"
    assert questions["email"]["prefill"] is None
    assert questions[None]["prefill"] is None

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [{**questions["amount"], "prefill": ""}]},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    amount = next(q for q in resp.json() if q["system_key"] == "amount")
    assert amount["prefill"] is None
    # A later save of regular questions must not restore the cleared prefill.
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {
                    "kind": "text",
                    "text_de": "Neu",
                    "text_en": "New",
                    "help_de": "",
                    "help_en": "",
                    "required": True,
                    "options": [],
                }
            ]
        },
        headers=ah,
    )
    assert (
        next(q for q in resp.json() if q["system_key"] == "amount")["prefill"]
        is None
    )


async def test_instant_join_reports_completion_mail_sent(
    client, db_session, monkeypatch
):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    amount = await _amount_question(client, token)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    payload = {
        "join_code": code,
        "username": "Clara",
        "password": PW,
        **NAMES,
        "email": "clara@example.com",
        "answers": [{"question_id": amount, "text": "25 €"}],
    }
    first = await client.post("/tournaments/join", json=payload)
    assert first.status_code == 200, first.text
    assert first.json()["tournament_id"] == tid
    assert first.json()["completion_mail_sent"] is True
    second = await client.post("/tournaments/join", json=payload)
    assert second.json()["completion_mail_sent"] is False


async def test_join_link_and_confirm_responses_report_mail_sent(
    client, db_session, monkeypatch
):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    amount = await _amount_question(client, token)
    r = await client.post(
        f"/join-links/{token}/account",
        json={
            "username": "Clara",
            "password": PW,
            "email": "clara@example.com",
            "answers": [{"question_id": amount, "text": "25 €"}],
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["tournament_id"] == tid
    assert r.json()["completion_mail_sent"] is True

    # /me for another confirmed account also reports the flag.
    other = await _confirmed_bearer(client, "Dora")
    r = await client.post(
        f"/join-links/{token}/me",
        headers=other,
        json={
            "email": "dora@example.com",
            "answers": [{"question_id": amount, "text": "25 €"}],
        },
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"tournament_id": tid, "completion_mail_sent": True}

    # staging + POST /signup-confirmations/{token} returns email and the flag.
    await staged(client, tid, token, username="Anna", email="anna@example.com")
    confirmation_token = mail["confirmations"][-1]["token"]
    r = await client.post(f"/signup-confirmations/{confirmation_token}")
    assert r.status_code == 200, r.text
    assert r.json()["tournament_id"] == tid
    assert r.json()["email"] == "anna@example.com"
    assert r.json()["completion_mail_sent"] is True


async def test_resend_completion_for_player(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    headers = await _confirmed_bearer(client, "Clara")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    amount = await _amount_question(client, token)
    joined = await client.post(
        "/tournaments/join",
        json={
            "join_code": code,
            "username": "Clara",
            "password": PW,
            **NAMES,
            "email": "clara@example.com",
            "answers": [{"question_id": amount, "text": "25 €"}],
        },
    )
    assert joined.status_code == 200, joined.text
    mail["completions"].clear()
    r = await client.post(
        f"/tournaments/{tid}/players/me/resend-completion", headers=headers
    )
    assert r.status_code == 204
    assert len(mail["completions"]) == 1
    sent = mail["completions"][0]
    assert (
        sent["to"] == "clara@example.com"
        and sent["username"] == "Clara"
        and sent["amount"] == "25 €"
    )
    r = await client.post(
        f"/tournaments/{tid}/players/me/resend-completion",
        headers=await _confirmed_bearer(client, "Nope"),
    )
    assert r.status_code == 404
    off_tid, _ = await make_mail_tournament(client, ah, enabled=False)
    off_code = (await client.get(f"/tournaments/{off_tid}")).json()["join_code"]
    r = await client.post(
        "/tournaments/join",
        json={
            "join_code": off_code,
            "username": "Clara",
            "password": PW,
            **NAMES,
        },
    )
    assert r.status_code == 200, r.text
    r = await client.post(
        f"/tournaments/{off_tid}/players/me/resend-completion", headers=headers
    )
    assert r.status_code == 400
    assert r.json()["detail"] == "Bestätigungsmail nicht verfügbar"


async def test_resend_completion_failure_is_502(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    headers = await _confirmed_bearer(client, "Clara")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    amount = await _amount_question(client, token)
    joined = await client.post(
        "/tournaments/join",
        json={
            "join_code": code,
            "username": "Clara",
            "password": PW,
            **NAMES,
            "email": "clara@example.com",
            "answers": [{"question_id": amount, "text": "25 €"}],
        },
    )
    assert joined.status_code == 200, joined.text

    from cobs.logic import mail as mail_module

    async def explode(*args, **kwargs):
        raise RuntimeError("smtp down")

    monkeypatch.setattr(mail_module, "send_completion", explode)
    r = await client.post(
        f"/tournaments/{tid}/players/me/resend-completion", headers=headers
    )
    assert r.status_code == 502
    assert r.json()["detail"] == "Die Mail konnte nicht verschickt werden."


async def test_join_check_returns_confirmed_email_only_after_password(
    client, db_session
):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    ok = await client.post(
        "/tournaments/join-check",
        json={
            "join_code": code,
            "username": "Clara",
            "password": PW,
            **NAMES,
        },
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["email"] == "clara@example.com"
    bad = await client.post(
        "/tournaments/join-check",
        json={
            "join_code": code,
            "username": "Clara",
            "password": "falsch-123",
            **NAMES,
        },
    )
    assert bad.status_code == 401 and "email" not in bad.json()
    link_ok = await client.post(
        f"/join-links/{token}/account/check",
        json={"username": "Clara", "password": PW},
    )
    assert link_ok.status_code == 200, link_ok.text
    assert link_ok.json()["email"] == "clara@example.com"
    new = await client.post(
        "/tournaments/join-check",
        json={
            "join_code": code,
            "username": "Neu",
            "password": PW,
            **NAMES,
        },
    )
    assert new.status_code == 200 and "email" not in new.json()


async def test_join_check_omits_unconfirmed_email(client, db_session):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    await _unconfirmed_account(client, db_session, "Unconf", "u@example.com")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post(
        "/tournaments/join-check",
        json={
            "join_code": code,
            "username": "Unconf",
            "password": PW,
            **NAMES,
        },
    )
    assert r.status_code == 200 and "email" not in r.json()
    r = await client.post(
        f"/join-links/{token}/account/check",
        json={"username": "Unconf", "password": PW},
    )
    assert r.status_code == 200 and "email" not in r.json()
    login = await client.post(
        "/auth/login", json={"username": "Unconf", "password": PW}
    )
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    r = await client.post(
        "/tournaments/join-by-code-check",
        json={"join_code": code},
        headers=headers,
    )
    assert r.status_code == 200 and "email" not in r.json()
    r = await client.post(f"/join-links/{token}/me/check", headers=headers)
    assert r.status_code == 200 and "email" not in r.json()

    confirmed = await _confirmed_bearer(client, "Confirmed")
    r = await client.post(
        "/tournaments/join-by-code-check",
        json={"join_code": code},
        headers=confirmed,
    )
    assert r.status_code == 200, r.text
    assert r.json()["email"] == "confirmed@example.com"
    r = await client.post(f"/join-links/{token}/me/check", headers=confirmed)
    assert r.status_code == 200, r.text
    assert r.json()["email"] == "confirmed@example.com"
