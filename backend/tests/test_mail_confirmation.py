from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from cobs.logic.pending import CONFIRMATION_FAILED
from cobs.logic.players import NAME_TAKEN_IN_TOURNAMENT
from cobs.models.pending import PendingSignup
from tests.conftest import PW
from tests.mail_helpers import fake_mail, make_mail_tournament, staged
from tests.casual_helpers import admin_headers


async def test_start_pending_reserves_name_and_mails(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    body = await staged(client, tid, token)
    assert body["email"] == "anna@example.com" and "expires_at" in body
    assert "access_token" not in body
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    assert row.username_key == "anna" and row.expires_at > datetime.now(timezone.utc) + timedelta(hours=47)
    assert [m["to"] for m in mail["confirmations"]] == ["anna@example.com"]


async def test_replace_keeps_deadline_and_changes_link(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    deadline = row.expires_at
    second = await staged(client, tid, token, email="anna@other.com")
    assert second["email"] == "anna@other.com"
    await db_session.refresh(row)
    assert row.expires_at == deadline
    assert mail["confirmations"][-1]["token"] != mail["confirmations"][0]["token"]


async def test_replace_with_wrong_password_does_not_mail(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    deadline = row.expires_at
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": "wrong-password-1",
        "first_name": "A", "last_name": "B", "email": "a@example.com"})
    assert r.status_code == 409
    assert len(mail["confirmations"]) == 1
    await db_session.refresh(row)
    assert row.expires_at == deadline


async def test_failed_send_leaves_no_row(client, db_session, monkeypatch):
    from cobs.logic import mail as mail_module

    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)

    async def explode(*args, **kwargs):
        raise RuntimeError("smtp down")

    monkeypatch.setattr(mail_module, "send_confirmation", explode)
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": PW, "first_name": "A", "last_name": "B",
        "email": "a@example.com"})
    assert r.status_code == 502
    assert r.json()["detail"] == CONFIRMATION_FAILED
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []


async def test_real_player_name_is_409_when_staging(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)

    detail = await client.get(f"/tournaments/{tid}")
    join_code = detail.json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": join_code, "username": "Anna", "password": PW,
        "first_name": "A", "last_name": "B"})
    assert r.status_code == 200, r.text

    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": "other-pw-123",
        "first_name": "A", "last_name": "B", "email": "other@example.com"})
    assert r.status_code == 409
    assert r.json()["detail"] == NAME_TAKEN_IN_TOURNAMENT
    assert len(mail["confirmations"]) == 0
