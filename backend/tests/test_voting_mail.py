import uuid
from datetime import datetime, timezone

from sqlalchemy import select

from cobs.models.tournament import TournamentPlayer
from cobs.models.user import User
from tests.casual_helpers import admin_headers
from tests.conftest import NAMES, PW
from tests.mail_helpers import fake_mail, make_mail_tournament, staged


async def _answers_for_code(client, code: str) -> list[dict]:
    info = await client.get("/tournaments/join-questions", params={"join_code": code})
    assert info.status_code == 200, info.text
    return [
        {"question_id": question["id"], "text": "x"}
        for question in info.json()["questions"]
        if question["system_key"] != "email"
    ]


async def _join_staged(client, tid, token, username, email, mail):
    await staged(client, tid, token, username=username, email=email)
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")
    assert r.status_code == 200, r.text


async def _confirmed_account(client, db_session, username: str, email: str) -> None:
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


async def test_transition_to_voting_mails_active_players(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await _join_staged(client, tid, token, "Anna", "anna@example.com", mail)
    await _join_staged(client, tid, token, "Bea", "bea@example.com", mail)
    bea = await db_session.scalar(select(TournamentPlayer).where(TournamentPlayer.tournament_id == uuid.UUID(tid)).join(User).where(User.username == "Bea"))
    bea.dropped = True
    await db_session.commit()
    mail["voting"].clear()
    r = await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    assert r.status_code == 200, r.text
    assert [(m["to"], m["username"]) for m in mail["voting"]] == [("anna@example.com", "Anna")]
    r = await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    assert r.status_code == 200
    assert len(mail["voting"]) == 1


async def test_transition_to_voting_without_flow_sends_nothing(client, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah, enabled=False)
    mail = fake_mail(monkeypatch)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={"join_code": code, "username": "Legacy", "password": PW, **NAMES})
    assert r.status_code == 200
    r = await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    assert r.status_code == 200
    assert mail["voting"] == []


async def test_reentering_voting_mails_all_again(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await _join_staged(client, tid, token, "Anna", "anna@example.com", mail)
    mail["voting"].clear()
    await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    assert len(mail["voting"]) == 1
    await client.patch(f"/tournaments/{tid}", json={"status": "DRAFTING"}, headers=ah)
    await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    assert len(mail["voting"]) == 2


async def test_late_instant_signup_while_voting_sends_completion_then_voting(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    mail = fake_mail(monkeypatch)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={"join_code": code, "username": "Clara", "password": PW, **NAMES, "email": "clara@example.com", "answers": await _answers_for_code(client, code)})
    assert r.status_code == 200, r.text
    assert [call for call in mail["order"] if call[1] == "clara@example.com"] == [
        ("completion", "clara@example.com"), ("voting", "clara@example.com")
    ]


async def test_late_confirmed_signup_while_voting_sends_completion_then_voting(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token, username="Anna", email="anna@example.com")
    mail["order"].clear()
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")
    assert r.status_code == 200, r.text
    assert mail["order"] == [
        ("completion", "anna@example.com"), ("voting", "anna@example.com")
    ]


async def test_voting_mail_attempted_when_completion_fails(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    await _confirmed_account(client, db_session, "Clara", "clara@example.com")
    await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
    voting = []
    async def fail(*args, **kwargs):
        raise RuntimeError("nope")
    async def record_voting(tournament, *, to, username):
        voting.append((to, username))
    from cobs.logic import mail as mail_module
    monkeypatch.setattr(mail_module, "send_completion", fail)
    monkeypatch.setattr(mail_module, "send_voting", record_voting)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={"join_code": code, "username": "Clara", "password": PW, **NAMES, "email": "clara@example.com", "answers": await _answers_for_code(client, code)})
    assert r.status_code == 200, r.text
    assert voting == [("clara@example.com", "Clara")]
