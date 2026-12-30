import asyncio
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, text

import cobs.app as app_module
from cobs.config import settings
from cobs.logic import pending
from cobs.logic.pending import CONFIRMATION_FAILED
from cobs.logic.players import NAME_TAKEN_IN_TOURNAMENT
from cobs.logic.secrets import decrypt_secret
from cobs.models.cube import TournamentCube
from cobs.models.draft import Draft
from cobs.models.pending import PendingSignup
from cobs.models.tournament import SignupAnswer, SignupQuestion, Tournament, TournamentPlayer
from cobs.models.user import User
from cobs.models.vote import CubeVote, VoteType
from tests.conftest import PW, TestSession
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


async def test_real_player_name_with_wrong_password_is_401_when_staging(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)

    reg = await client.post("/auth/register", json={
        "username": "Anna", "password": PW, "first_name": "A", "last_name": "B"})
    assert reg.status_code == 201
    user = await db_session.scalar(select(User).where(User.username == "Anna"))
    user.email = "anna@example.com"
    user.email_confirmed_at = datetime.now(timezone.utc)
    await db_session.commit()

    detail = await client.get(f"/tournaments/{tid}")
    join_code = detail.json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": join_code, "username": "Anna", "password": PW,
        "first_name": "A", "last_name": "B", "email": "anna@example.com"})
    assert r.status_code == 200, r.text

    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": "other-pw-123",
        "first_name": "A", "last_name": "B", "email": "other@example.com"})
    # The password is checked before anything else is said about the name.
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid password"
    assert len(mail["confirmations"]) == 0


async def test_all_four_join_paths_stage(client, monkeypatch):
    ah = await admin_headers(client)
    fake_mail(monkeypatch)

    tid, token = await make_mail_tournament(client, ah)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": code, "username": "Anna", "password": PW,
        "first_name": "A", "last_name": "B", "email": "a@example.com"})
    assert r.status_code == 202 and "access_token" not in r.json()

    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Bea", "password": PW, "first_name": "B", "last_name": "C",
        "email": "b@example.com"})
    assert r.status_code == 202 and "access_token" not in r.json()

    # The authenticated paths use the admin's own name, so each needs its own event.
    tid, token = await make_mail_tournament(client, ah)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join-by-code", headers=ah,
                          json={"join_code": code, "email": "admin@example.com"})
    assert r.status_code == 202 and "tournament_id" not in r.json()

    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/me", headers=ah,
                          json={"email": "admin@example.com"})
    assert r.status_code == 202 and "tournament_id" not in r.json()


async def test_guests_are_refused_on_mail_events(client):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/guests", json={"username": "Bo"})
    assert r.status_code == 400
    assert r.json()["detail"] == "Gäste können bei diesem Event nicht teilnehmen"


async def test_confirmed_account_with_same_address_joins_instantly(client, db_session):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    reg = await client.post("/auth/register", json={
        "username": "Clara", "password": PW, "first_name": "C", "last_name": "D"})
    assert reg.status_code == 201
    user = await db_session.scalar(select(User).where(User.username == "Clara"))
    user.email = "clara@example.com"
    user.email_confirmed_at = datetime.now(timezone.utc)
    await db_session.commit()
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": code, "username": "Clara", "password": PW,
        "first_name": "C", "last_name": "D", "email": "Clara@Example.com"})
    assert r.status_code == 200 and "access_token" in r.json()


async def test_confirm_creates_player_answers_votes_and_mails(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    link = mail["confirmations"][-1]["token"] if (await staged(client, tid, token)) else None
    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 200 and r.json()["tournament_id"] == tid
    me = await client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["username"] == "Anna" and me.json()["email"] == "anna@example.com"
    players = (await client.get(f"/tournaments/{tid}")).json()["players"]
    assert [p["username"] for p in players] == ["Anna"]
    assert [m["to"] for m in mail["completions"]] == ["anna@example.com"]
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []

    tp = await db_session.scalar(
        select(TournamentPlayer).where(TournamentPlayer.tournament_id == uuid.UUID(tid))
    )
    assert tp is not None
    questions = (await db_session.execute(
        select(SignupQuestion).where(SignupQuestion.tournament_id == uuid.UUID(tid))
    )).scalars().all()
    answers = (await db_session.execute(
        select(SignupAnswer).where(SignupAnswer.tournament_player_id == tp.id)
    )).scalars().all()
    assert len(answers) == len(questions) == 2
    assert {a.question_id: a.text for a in answers} == {q.id: "x" for q in questions}
    cubes = (await db_session.execute(
        select(TournamentCube).where(TournamentCube.tournament_id == uuid.UUID(tid))
    )).scalars().all()
    votes = (await db_session.execute(
        select(CubeVote).where(CubeVote.tournament_player_id == tp.id)
    )).scalars().all()
    assert len(votes) == len(cubes) == 1
    assert {v.tournament_cube_id: v.vote for v in votes} == {
        tc.id: VoteType.NEUTRAL for tc in cubes
    }


async def test_second_confirm_is_404(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]
    first = await client.post(f"/signup-confirmations/{link}")
    assert first.status_code == 200
    second = await client.post(f"/signup-confirmations/{link}")
    assert second.status_code == 404
    assert second.json()["detail"] == "Link ungültig"
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []


async def test_expired_row_is_410_with_naive_datetime(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]
    naive_past = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=1)
    await db_session.execute(
        text("UPDATE pending_signups SET expires_at = :when"),
        {"when": naive_past.strftime("%Y-%m-%d %H:%M:%S.%f")},
    )
    await db_session.commit()
    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 410
    assert r.json()["detail"] == "Link ist abgelaufen"
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []


async def test_token_of_other_row_is_404(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token, username="Anna", email="anna@example.com")
    link_a = mail["confirmations"][-1]["token"]
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    row_b = await db_session.scalar(
        select(PendingSignup).where(PendingSignup.username_key == "bea")
    )
    mac_a = link_a.split(".", 1)[1]
    r = await client.post(f"/signup-confirmations/{row_b.id}.{mac_a}")
    assert r.status_code == 404
    assert len((await db_session.execute(select(PendingSignup))).scalars().all()) == 2


async def test_confirm_when_closed_is_400_and_drops_row(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]
    db_session.add(Draft(tournament_id=uuid.UUID(tid), round_number=1))
    await db_session.commit()
    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 400 and r.json()["detail"] == "Anmeldung ist geschlossen"
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []
    assert mail["completions"] == []


async def test_tampered_token_is_404(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]
    id_part, mac = link.split(".", 1)
    r = await client.post(f"/signup-confirmations/{id_part}.{'A' * len(mac)}")
    assert r.status_code == 404
    assert len((await db_session.execute(select(PendingSignup))).scalars().all()) == 1


async def test_join_questions_reports_email_required(client):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    questions = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [{"kind": "text", "text_de": "Q", "text_en": "Q"}]},
        headers=ah,
    )
    assert questions.status_code == 200
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.get(f"/tournaments/join-questions?join_code={code}")
    assert r.status_code == 200
    assert r.json()["email_required"] is True and len(r.json()["questions"]) == 1


async def test_join_link_info_reports_email_required(client):
    ah = await admin_headers(client)
    _, token = await make_mail_tournament(client, ah)
    r = await client.get(f"/join-links/{token}")
    assert r.status_code == 200
    assert r.json()["email_required"] is True


async def test_manager_lists_and_deletes_pending(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    await staged(client, tid, token)
    r = await client.get(f"/tournaments/{tid}/pending-signups", headers=ah)
    assert [p["username"] for p in r.json()] == ["Anna"]
    assert set(r.json()[0]) == {"id", "username", "email", "expires_at"}
    pid = r.json()[0]["id"]
    assert (await client.delete(f"/tournaments/{tid}/pending-signups/{pid}", headers=ah)).status_code == 204
    assert (await client.get(f"/tournaments/{tid}/pending-signups", headers=ah)).json() == []
    # the name is free again: the same name stages again, even with another password
    again = await staged(client, tid, token, password="another-pass-1")
    assert again["email"] == "anna@example.com"


async def test_pending_list_is_manager_only(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    await staged(client, tid, token)
    reg = await client.post("/auth/register", json={
        "username": "Player", "password": PW, "first_name": "P", "last_name": "Q"})
    ph = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    assert (await client.get(f"/tournaments/{tid}/pending-signups", headers=ph)).status_code == 403


async def test_me_returns_email(client, db_session):
    reg = await client.post("/auth/register", json={
        "username": "Dora", "password": PW, "first_name": "D", "last_name": "E"})
    assert reg.status_code == 201
    user = await db_session.scalar(select(User).where(User.username == "Dora"))
    user.email = "dora@example.com"
    await db_session.commit()
    r = await client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {reg.json()['access_token']}"},
    )
    assert r.status_code == 200
    assert r.json()["email"] == "dora@example.com"


async def _empty_tournament(client, ah, name: str) -> str:
    created = await client.post(
        "/tournaments", json={"name": name}, headers=ah
    )
    assert created.status_code == 201, created.text
    return created.json()["id"]


async def _configure_mail(client, tid: str, ah: dict):
    resp = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={
            "address": "username@example.com",
            "host": "smtp.example.com",
            "port": 465,
            "password": "app-pw",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp


async def test_mail_settings_roundtrip_keeps_password_secret(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Settings")

    put = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={
            "port": 465,
            "address": "username@example.com",
            "host": "smtp.example.com",
            "password": "app-pw",
        },
    )
    assert put.status_code == 200, put.text
    assert put.json() == {
        "port": 465,
        "address": "username@example.com",
        "host": "smtp.example.com",
        "password_set": True,
    }
    assert "app-pw" not in put.text
    get = await client.get(f"/tournaments/{tid}/mail-settings", headers=ah)
    assert get.status_code == 200
    assert get.json() == put.json()
    assert "app-pw" not in get.text

    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        enc = stored.mail_password_enc
        assert stored.mail_host == "smtp.example.com"
        assert stored.mail_username == "username@example.com"
        assert stored.mail_port == 465
    assert enc is not None and enc != "app-pw"
    assert decrypt_secret(enc) == "app-pw"

    for body in (
        {"port": 465, "address": "username@example.com", "host": "smtp.example.com"},
        {"port": 465, "address": "username@example.com", "host": "smtp.example.com", "password": ""},
    ):
        again = await client.put(
            f"/tournaments/{tid}/mail-settings", headers=ah, json=body
        )
        assert again.status_code == 200, again.text
        assert again.json()["password_set"] is True
        async with TestSession() as session:
            stored = await session.get(Tournament, uuid.UUID(tid))
            assert stored.mail_password_enc == enc

    changed = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"port": 587, "address": "other@example.com", "host": "smtp.example.org"},
    )
    # The stored password is never sent to another server or address.
    assert changed.status_code == 422, changed.text
    assert changed.json()["detail"].startswith("password:")
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host == "smtp.example.com"
        assert stored.mail_password_enc == enc

    changed = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"port": 587, "address": "other@example.com", "host": "smtp.example.org",
              "password": "new-pw"},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json() == {
        "port": 587,
        "address": "other@example.com",
        "host": "smtp.example.org",
        "password_set": True,
    }
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host == "smtp.example.org"
        assert stored.mail_username == "other@example.com"
        assert stored.mail_port == 587
        assert decrypt_secret(stored.mail_password_enc) == "new-pw"


async def test_mail_settings_trim_address_and_host(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Trim")

    put = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={
            "address": "  club@example.com  ",
            "host": "  smtp.example.org  ",
            "port": 465,
            "password": "app-pw",
        },
    )
    assert put.status_code == 200, put.text
    assert put.json() == {
        "address": "club@example.com",
        "host": "smtp.example.org",
        "port": 465,
        "password_set": True,
    }
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_username == "club@example.com"
        assert stored.mail_host == "smtp.example.org"


async def test_mail_settings_validate_port_and_blank_fields(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Port")

    for port in (0, 65536, "465", 465.5, True):
        bad = await client.put(
            f"/tournaments/{tid}/mail-settings",
            headers=ah,
            json={
                "port": port,
                "address": "username@example.com",
                "host": "smtp.example.com",
                "password": "app-pw",
            },
        )
        assert bad.status_code == 422
        detail = bad.json()["detail"]
        assert isinstance(detail, str) and "Port" in detail

    for port in (1, 65535):
        ok = await client.put(
            f"/tournaments/{tid}/mail-settings",
            headers=ah,
            json={
                "port": port,
                "address": "username@example.com",
                "host": "smtp.example.com",
                "password": "app-pw",
            },
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["port"] == port

    blank = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"port": None, "address": "", "host": "", "password": ""},
    )
    assert blank.status_code == 200, blank.text
    assert blank.json() == {
        "port": None,
        "address": None,
        "host": None,
        "password_set": False,
    }
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host is None
        assert stored.mail_port is None
        assert stored.mail_username is None
        assert stored.mail_password_enc is None


async def test_mail_settings_validate_address_and_host(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Format")

    base = {"port": 465, "host": "smtp.example.com", "password": "app-pw"}
    for address in ("no-at", "a@b@c", "@example.com", "club@"):
        bad = await client.put(
            f"/tournaments/{tid}/mail-settings",
            headers=ah,
            json={**base, "address": address},
        )
        assert bad.status_code == 422
        detail = bad.json()["detail"]
        assert isinstance(detail, str) and "Mailadresse" in detail

    for host in ("smtp://smtp.example.com", "smtp.example.com/path", "post eo.de"):
        bad = await client.put(
            f"/tournaments/{tid}/mail-settings",
            headers=ah,
            json={**base, "address": "username@example.com", "host": host},
        )
        assert bad.status_code == 422
        detail = bad.json()["detail"]
        assert isinstance(detail, str) and "Host" in detail

    minimal = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={**base, "address": "a@b"},
    )
    assert minimal.status_code == 200, minimal.text
    assert minimal.json()["address"] == "a@b"


async def test_mail_settings_require_password_for_new_account(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Password")

    for extra in ({}, {"password": ""}):
        bad = await client.put(
            f"/tournaments/{tid}/mail-settings",
            headers=ah,
            json={
                "address": "username@example.com",
                "host": "smtp.example.com",
                "port": 465,
                **extra,
            },
        )
        assert bad.status_code == 422
        detail = bad.json()["detail"]
        assert isinstance(detail, str) and "Passwort" in detail


async def test_mail_settings_reject_partial_account(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Partial")
    await _configure_mail(client, tid, ah)
    required = await client.patch(
        f"/tournaments/{tid}", headers=ah, json={"require_email": True}
    )
    assert required.status_code == 200, required.text

    for body in (
        {"address": "", "host": "smtp.example.com", "port": 465},
        {"address": "username@example.com", "host": "   ", "port": 465},
        {"address": "username@example.com", "host": "smtp.example.com", "port": None},
    ):
        bad = await client.put(
            f"/tournaments/{tid}/mail-settings", headers=ah, json=body
        )
        assert bad.status_code == 422
        assert isinstance(bad.json()["detail"], str)

    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host == "smtp.example.com"
        assert stored.mail_username == "username@example.com"
        assert stored.mail_port == 465


async def test_mail_settings_reject_password_only(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Password Only")

    bad = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"address": "", "host": "   ", "port": None, "password": "app-pw"},
    )
    assert bad.status_code == 422
    detail = bad.json()["detail"]
    assert isinstance(detail, str) and "Passwort" in detail

    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_password_enc is None


async def test_mail_settings_clear_account(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Clear")
    await _configure_mail(client, tid, ah)

    clear = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"address": "   ", "host": "  ", "port": None, "password": ""},
    )
    assert clear.status_code == 200, clear.text
    assert clear.json() == {
        "address": None,
        "host": None,
        "port": None,
        "password_set": False,
    }
    get = await client.get(f"/tournaments/{tid}/mail-settings", headers=ah)
    assert get.status_code == 200
    assert get.json() == clear.json()

    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host is None
        assert stored.mail_port is None
        assert stored.mail_username is None
        assert stored.mail_password_enc is None


async def test_mail_settings_clear_rejected_when_require_email_on(client):
    ah = await admin_headers(client)
    tid = await _empty_tournament(client, ah, "Mail Clear Required")
    await _configure_mail(client, tid, ah)
    required = await client.patch(
        f"/tournaments/{tid}", headers=ah, json={"require_email": True}
    )
    assert required.status_code == 200, required.text

    bad = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={"address": "", "host": "", "port": None, "password": ""},
    )
    assert bad.status_code == 422
    detail = bad.json()["detail"]
    assert isinstance(detail, str) and "E-Mail" in detail

    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.mail_host == "smtp.example.com"
        assert stored.mail_port == 465
        assert stored.mail_username == "username@example.com"
        assert stored.mail_password_enc is not None
        assert decrypt_secret(stored.mail_password_enc) == "app-pw"


async def test_confirm_expiry_hours_patch_and_bounds(client):
    ah = await admin_headers(client)
    created = await client.post(
        "/tournaments", json={"name": "Expiry Hours"}, headers=ah
    )
    assert created.status_code == 201, created.text
    tid = created.json()["id"]

    ok = await client.patch(
        f"/tournaments/{tid}", headers=ah, json={"confirm_expiry_hours": 12}
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["confirm_expiry_hours"] == 12
    async with TestSession() as session:
        stored = await session.get(Tournament, uuid.UUID(tid))
        assert stored.confirm_expiry_hours == 12

    for hours in (0, 721):
        bad = await client.patch(
            f"/tournaments/{tid}", headers=ah,
            json={"confirm_expiry_hours": hours},
        )
        assert bad.status_code == 422


async def test_require_email_needs_mail_settings(client):
    ah = await admin_headers(client)
    created = await client.post(
        "/tournaments", json={"name": "No Mail"}, headers=ah
    )
    assert created.status_code == 201, created.text
    tid = created.json()["id"]

    r = await client.patch(
        f"/tournaments/{tid}", headers=ah, json={"require_email": True}
    )
    assert r.status_code == 422
    assert r.json()["detail"] == "require_email: erst Mailkonto einrichten"

    put = await client.put(
        f"/tournaments/{tid}/mail-settings",
        headers=ah,
        json={
            "port": 465,
            "address": "username@example.com",
            "host": "smtp.example.com",
            "password": "app-pw",
        },
    )
    assert put.status_code == 200, put.text
    r = await client.patch(
        f"/tournaments/{tid}", headers=ah, json={"require_email": True}
    )
    assert r.status_code == 200, r.text
    assert r.json()["require_email"] is True


async def test_mail_settings_are_not_public(client):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    resp = await client.get(f"/tournaments/{tid}")
    assert resp.status_code == 200
    detail = resp.json()
    assert "mail_host" not in detail and "mail_username" not in detail
    assert not {
        "mail_host",
        "mail_port",
        "mail_username",
        "mail_password_enc",
        "mail_password",
    } & set(detail)
    assert "smtp.example.com" not in resp.text
    assert "username@example.com" not in resp.text


async def test_delete_expired_removes_only_expired(db_session):
    now = datetime.now(timezone.utc)
    T = uuid.uuid4()
    db_session.add_all([
        PendingSignup(tournament_id=T, username="Anna", username_key="anna",
                      password_hash="x", email="a@example.com", answers=[],
                      expires_at=now - timedelta(minutes=1)),
        PendingSignup(tournament_id=T, username="Zoe", username_key="zoe",
                      password_hash="x", email="z@example.com", answers=[],
                      expires_at=now + timedelta(minutes=1)),
    ])
    await db_session.flush()
    assert await pending.delete_expired(db_session) == 1
    remaining = (await db_session.execute(select(PendingSignup))).scalars().all()
    assert [r.username for r in remaining] == ["Zoe"]


async def test_lifespan_sweeps_expired_pending_and_stops_on_shutdown(monkeypatch):
    monkeypatch.setattr(settings, "confirm_sweep_seconds", 0.05)
    monkeypatch.setattr(app_module, "async_session", TestSession, raising=False)
    swept = asyncio.Event()
    calls = 0
    original = pending.delete_expired

    async def recording_delete(db):
        nonlocal calls
        calls += 1
        count = await original(db)
        if count:
            swept.set()
        return count

    monkeypatch.setattr(pending, "delete_expired", recording_delete)
    now = datetime.now(timezone.utc)
    async with TestSession() as session:
        session.add(PendingSignup(
            tournament_id=uuid.uuid4(), username="Anna", username_key="anna",
            password_hash="x", email="a@example.com", answers=[],
            expires_at=now - timedelta(minutes=1)))
        await session.commit()

    app = app_module.create_app()
    async with app.router.lifespan_context(app):
        await asyncio.wait_for(swept.wait(), timeout=2)
        async with TestSession() as session:
            remaining = (await session.execute(select(PendingSignup))).scalars().all()
        assert remaining == []
    calls_at_shutdown = calls

    async with TestSession() as session:
        session.add(PendingSignup(
            tournament_id=uuid.uuid4(), username="Bea", username_key="bea",
            password_hash="x", email="b@example.com", answers=[],
            expires_at=now - timedelta(minutes=1)))
        await session.commit()
    await asyncio.sleep(0.1)
    async with TestSession() as session:
        remaining = (await session.execute(select(PendingSignup))).scalars().all()
    assert [r.username for r in remaining] == ["Bea"]
    assert calls == calls_at_shutdown
