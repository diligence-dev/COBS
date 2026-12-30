import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from cobs.logic import mail as mail_module
from cobs.logic import pending, waitlist
from cobs.logic.signup_links import signup_token
from cobs.logic.waitlist import reserved_seats, seat_free
from cobs.models.area import Area
from cobs.models.draft import Draft
from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import Tournament, TournamentPlayer
from cobs.models.user import User
from tests.casual_helpers import admin_headers
from tests.conftest import NAMES, PW
from tests.mail_helpers import fake_mail, make_mail_tournament, staged


async def test_waitlisted_row_has_nullable_deadline(db_session):
    row = PendingSignup(
        tournament_id=uuid.uuid4(), username="Anna", username_key="anna",
        password_hash="x", email="a@example.com", answers=[],
        state=WAITLISTED, expires_at=None,
    )
    db_session.add(row)
    await db_session.flush()
    assert row.state == WAITLISTED and row.expires_at is None


def test_new_columns_and_defaults():
    t, tp, p = Tournament.__table__.c, TournamentPlayer.__table__.c, PendingSignup.__table__.c
    assert t.capacity.nullable and t.capacity.default is None
    assert t.payment_enabled.default.arg is False
    assert t.payment_deadline_days.nullable and t.payment_info_de.nullable and t.payment_info_en.nullable
    assert tp.paid.default.arg is False and tp.confirmed_at.nullable
    assert p.state.default.arg == CONFIRMING and p.state.nullable is False


async def _add_tournament(session, *, capacity=None, player_count=0):
    area = Area(name=f"Area {uuid.uuid4().hex}")
    session.add(area)
    await session.flush()
    tournament = Tournament(
        name="Event", join_code=uuid.uuid4().hex[:8], area_id=area.id, capacity=capacity
    )
    session.add(tournament)
    await session.flush()
    players = []
    for _ in range(player_count):
        user = User(username=f"user-{uuid.uuid4().hex}", password_hash="x")
        session.add(user)
        await session.flush()
        player = TournamentPlayer(tournament_id=tournament.id, user_id=user.id)
        session.add(player)
        players.append(player)
    await session.flush()
    return tournament, players


def _pending(tournament_id, username, *, state, expires_at):
    return PendingSignup(
        tournament_id=tournament_id, username=username, username_key=username,
        password_hash="x", email=f"{username}@example.com", answers=[],
        state=state, expires_at=expires_at,
    )


async def test_reserved_seats_counts_players_and_confirming(db_session):
    now = datetime.now(timezone.utc)
    tournament, players = await _add_tournament(db_session, player_count=2)
    players[1].dropped = True
    db_session.add_all([
        _pending(tournament.id, "confirming", state=CONFIRMING,
                 expires_at=now + timedelta(hours=1)),
        _pending(tournament.id, "expired", state=CONFIRMING,
                 expires_at=now - timedelta(hours=1)),
        _pending(tournament.id, "waitlisted", state=WAITLISTED, expires_at=None),
    ])
    await db_session.flush()
    assert await reserved_seats(db_session, tournament.id) == 2


async def test_seat_free_without_capacity_is_always_true(db_session):
    unlimited, _ = await _add_tournament(db_session, player_count=3, capacity=None)
    assert await seat_free(db_session, unlimited)

    full, _ = await _add_tournament(db_session, player_count=2, capacity=2)
    assert not await seat_free(db_session, full)

    open_seat, _ = await _add_tournament(db_session, player_count=2, capacity=3)
    assert await seat_free(db_session, open_seat)


async def test_signup_at_full_capacity_lands_on_waitlist(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)                       # takes the last seat
    second = await staged(client, tid, token, username="Bea", email="bea@example.com")
    assert second["expires_at"] is None                    # D6: no deadline to show
    row = (await db_session.execute(select(PendingSignup).where(
        PendingSignup.username_key == "bea"))).scalar_one()
    assert row.state == WAITLISTED and row.expires_at is None
    assert [m["to"] for m in mail["waitlisted"]] == ["bea@example.com"]
    assert len(mail["confirmations"]) == 1                 # only Anna's


async def test_replace_while_waitlisted_keeps_position(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)                       # seat gone
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    row = (await db_session.execute(select(PendingSignup).where(
        PendingSignup.username_key == "bea"))).scalar_one()
    created, position_mail = row.created_at, len(mail["waitlisted"])
    again = await staged(client, tid, token, username="Bea", email="bea@other.com")
    await db_session.refresh(row)
    assert row.state == WAITLISTED and row.created_at == created          # D4
    assert row.email == "bea@other.com"
    assert len(mail["waitlisted"]) == position_mail + 1                  # mail resent
    assert len(mail["confirmations"]) == 1


async def test_delete_expired_keeps_waitlisted_rows(db_session):
    now = datetime.now(timezone.utc)
    tid = uuid.uuid4()
    db_session.add_all([
        PendingSignup(tournament_id=tid, username="A", username_key="a", password_hash="x",
                      email="a@example.com", answers=[], state=WAITLISTED, expires_at=None),
        PendingSignup(tournament_id=tid, username="B", username_key="b", password_hash="x",
                      email="b@example.com", answers=[], state=CONFIRMING,
                      expires_at=now - timedelta(minutes=1)),
    ])
    await db_session.flush()
    assert await pending.delete_expired(db_session) == 1
    remaining = (await db_session.execute(select(PendingSignup))).scalars().all()
    assert [r.username for r in remaining] == ["A"]


async def test_waitlisted_token_is_invalid_and_keeps_row(client, db_session):
    tournament, _ = await _add_tournament(db_session)
    row = _pending(tournament.id, "Bea", state=WAITLISTED, expires_at=None)
    db_session.add(row)
    await db_session.flush()
    token = signup_token(row.id, row.email)
    row_id = row.id
    await db_session.commit()
    r = await client.post(f"/signup-confirmations/{token}")
    assert r.status_code == 404
    assert r.json()["detail"] == "Link ungültig"
    db_session.expire_all()
    kept = await db_session.get(PendingSignup, row_id)
    assert kept is not None and kept.state == WAITLISTED and kept.expires_at is None


async def _confirmed_account(client, db_session, username: str, email: str) -> dict:
    reg = await client.post("/auth/register", json={
        "username": username, "password": PW, "first_name": "A", "last_name": "B"})
    assert reg.status_code == 201
    user = await db_session.scalar(select(User).where(User.username == username))
    user.email = email
    user.email_confirmed_at = datetime.now(timezone.utc)
    await db_session.commit()
    login = await client.post("/auth/login", json={"username": username, "password": PW})
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


async def test_confirmed_account_at_capacity_is_waitlisted(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)                       # seat gone
    headers = await _confirmed_account(client, db_session, "Player", "that@example.com")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join-by-code", headers=headers,
                          json={"join_code": code, "email": "that@example.com"})
    assert r.status_code == 202 and r.json()["expires_at"] is None
    row = (await db_session.execute(select(PendingSignup).where(
        PendingSignup.username_key == "player"))).scalar_one()
    assert row.state == WAITLISTED and row.user_id is not None
    assert [m["to"] for m in mail["waitlisted"]][-1] == "that@example.com"


async def test_confirmed_account_with_free_seat_joins_instantly(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=2)
    fake_mail(monkeypatch)
    await staged(client, tid, token)                       # one seat left
    await _confirmed_account(client, db_session, "Player", "that@example.com")
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": code, "username": "Player", "password": PW,
        "first_name": "A", "last_name": "B", "email": "that@example.com"})
    assert r.status_code == 200 and "access_token" in r.json()
    rows = (await db_session.execute(select(PendingSignup))).scalars().all()
    assert [row.username_key for row in rows] == ["anna"]


async def _set_capacity(db_session, tid: str, capacity: int) -> None:
    tournament = await db_session.get(Tournament, uuid.UUID(tid))
    tournament.capacity = capacity
    await db_session.commit()


async def test_sweep_promotes_fifo_while_seats_are_free(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=2)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    await staged(client, tid, token, username="Carla", email="carla@example.com")
    await staged(client, tid, token, username="Dana", email="dana@example.com")
    now = datetime.now(timezone.utc)
    rows = (await db_session.execute(select(PendingSignup).where(
        PendingSignup.tournament_id == uuid.UUID(tid)))).scalars().all()
    by_name = {row.username: row for row in rows}
    for offset, name in enumerate(["Anna", "Bea", "Carla", "Dana"]):
        by_name[name].created_at = now + timedelta(seconds=offset)
    await _set_capacity(db_session, tid, 4)
    await waitlist.run_sweep(db_session)
    rows = (await db_session.execute(select(PendingSignup).where(
        PendingSignup.state == CONFIRMING).order_by(PendingSignup.created_at))).scalars().all()
    assert [r.username for r in rows] == ["Anna", "Bea", "Carla", "Dana"]
    assert [m["to"] for m in mail["confirmations"][-2:]] == ["carla@example.com", "dana@example.com"]
    promoted = {r.username: r for r in rows}
    for name in ("Carla", "Dana"):
        assert promoted[name].expires_at > now + timedelta(hours=47)


async def test_sweep_promotes_only_free_seats(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    await staged(client, tid, token, username="Carla", email="carla@example.com")
    await waitlist.run_sweep(db_session)
    rows = {r.username: r for r in (await db_session.execute(select(PendingSignup))).scalars().all()}
    assert rows["Anna"].state == CONFIRMING and rows["Anna"].expires_at is not None
    assert rows["Bea"].state == WAITLISTED and rows["Bea"].expires_at is None
    assert rows["Carla"].state == WAITLISTED and rows["Carla"].expires_at is None
    assert len(mail["confirmations"]) == 1


async def test_sweep_skips_closed_registration(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    await _set_capacity(db_session, tid, 2)  # one free seat for Bea
    db_session.add(Draft(tournament_id=uuid.UUID(tid), round_number=1))
    await db_session.commit()
    await waitlist.run_sweep(db_session)
    row = await db_session.scalar(select(PendingSignup).where(
        PendingSignup.username_key == "bea"))
    assert row.state == WAITLISTED and row.expires_at is None
    assert len(mail["confirmations"]) == 1


async def test_sweep_mail_failure_rolls_back(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=2)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    await staged(client, tid, token, username="Carla", email="carla@example.com")
    await staged(client, tid, token, username="Dana", email="dana@example.com")
    await _set_capacity(db_session, tid, 4)
    fake_send = mail_module.send_confirmation
    calls = 0

    async def failing_send(tournament, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("smtp down")
        await fake_send(tournament, **kwargs)

    monkeypatch.setattr(mail_module, "send_confirmation", failing_send)
    await waitlist.run_sweep(db_session)
    rows = {r.username: r for r in (await db_session.execute(select(PendingSignup))).scalars().all()}
    assert calls == 2
    assert rows["Anna"].state == CONFIRMING and rows["Bea"].state == CONFIRMING
    for name in ("Carla", "Dana"):
        assert rows[name].state == WAITLISTED and rows[name].expires_at is None
    assert [m["to"] for m in mail["confirmations"]][-1] == "carla@example.com"


async def test_drop_frees_a_seat_and_sweep_promotes(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")
    assert r.status_code == 200
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    player = await db_session.scalar(select(TournamentPlayer).where(
        TournamentPlayer.tournament_id == uuid.UUID(tid)))
    r = await client.patch(f"/tournaments/{tid}/players/{player.id}/drop", headers=ah)
    assert r.status_code == 200
    await waitlist.run_sweep(db_session)
    row = await db_session.scalar(select(PendingSignup).where(
        PendingSignup.username_key == "bea"))
    assert row.state == CONFIRMING and row.expires_at is not None
    assert [m["to"] for m in mail["confirmations"]][-1] == "bea@example.com"
    assert [m["to"] for m in mail["completions"]] == ["anna@example.com"]


async def test_payment_settings_require_all_fields_when_enabled(client):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    put = await client.put(f"/tournaments/{tid}/payment-settings", headers=ah,
                           json={"enabled": True, "deadline_days": None,
                                 "info_de": "", "info_en": ""})
    assert put.status_code == 422
    assert put.json()["detail"] == "payment_enabled: erst Zahlungsfrist und beide Texte setzen"
    ok = await client.put(f"/tournaments/{tid}/payment-settings", headers=ah,
                          json={"enabled": True, "deadline_days": 7,
                                "info_de": "Überweise 10€ an den Verein.",
                                "info_en": "Transfer 10 EUR to the club."})
    assert ok.status_code == 200 and ok.json()["enabled"] is True
    get = await client.get(f"/tournaments/{tid}/payment-settings", headers=ah)
    assert get.json()["deadline_days"] == 7


async def test_disabling_payment_keeps_values(client):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    values = {
        "deadline_days": 7,
        "info_de": "Überweise 10€ an den Verein.",
        "info_en": "Transfer 10 EUR to the club.",
    }
    enabled = await client.put(f"/tournaments/{tid}/payment-settings", headers=ah,
                               json={"enabled": True, **values})
    assert enabled.status_code == 200
    disabled = await client.put(f"/tournaments/{tid}/payment-settings", headers=ah,
                                json={"enabled": False, **values})
    assert disabled.status_code == 200 and disabled.json()["enabled"] is False
    bare = await client.put(f"/tournaments/{tid}/payment-settings", headers=ah,
                            json={"enabled": False})
    assert bare.status_code == 422
    get = await client.get(f"/tournaments/{tid}/payment-settings", headers=ah)
    assert get.status_code == 200
    assert get.json() == {"enabled": False, **values}


async def test_capacity_requires_email(client):
    ah = await admin_headers(client)
    created = await client.post("/tournaments", json={"name": "No Mail"}, headers=ah)
    assert created.status_code == 201
    tid = created.json()["id"]
    r = await client.patch(f"/tournaments/{tid}", headers=ah, json={"capacity": 5})
    assert r.status_code == 422
    assert r.json()["detail"] == "capacity: braucht aktivierte Mailbestätigung"

    mail_tid, _ = await make_mail_tournament(client, ah)
    r = await client.patch(f"/tournaments/{mail_tid}", headers=ah,
                           json={"require_email": True, "capacity": 5})
    assert r.status_code == 200
    assert r.json()["capacity"] == 5


async def test_capacity_is_public(client):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah, capacity=5)
    assert (await client.get(f"/tournaments/{tid}")).json()["capacity"] == 5


async def test_confirm_completion_mail_carries_pay_deadline(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=5)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    link = mail["confirmations"][-1]["token"]
    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 200
    sent = mail["completions"][-1]
    assert sent["amount"] == "x"
    pay_deadline = sent["pay_deadline"]
    assert pay_deadline is not None
    assert pay_deadline - datetime.now(timezone.utc) >= timedelta(days=7) - timedelta(minutes=1)


async def test_confirmed_at_is_set_on_every_join(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    mail = fake_mail(monkeypatch)

    # mail path: staged + confirm
    mail_tid, token = await make_mail_tournament(client, ah)
    await staged(client, mail_tid, token)
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")
    assert r.status_code == 200
    tp = await db_session.scalar(select(TournamentPlayer).where(
        TournamentPlayer.tournament_id == uuid.UUID(mail_tid)))
    assert tp.confirmed_at is not None

    # instant path: a require_email event with a confirmed account and a free seat
    instant_tid, _ = await make_mail_tournament(client, ah, capacity=2)
    await _confirmed_account(client, db_session, "Player", "that@example.com")
    code = (await client.get(f"/tournaments/{instant_tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": code, "username": "Player", "password": PW,
        "first_name": "A", "last_name": "B", "email": "that@example.com"})
    assert r.status_code == 200 and "access_token" in r.json()
    tp = await db_session.scalar(select(TournamentPlayer).where(
        TournamentPlayer.tournament_id == uuid.UUID(instant_tid)))
    assert tp.confirmed_at is not None

    # plain path: an event without require_email
    created = await client.post("/tournaments", json={"name": "Plain"}, headers=ah)
    assert created.status_code == 201
    plain_tid = created.json()["id"]
    r = await client.post("/tournaments/join", json={
        "join_code": created.json()["join_code"], "username": "PlainPlayer",
        "password": PW, **NAMES})
    assert r.status_code == 200
    tp = await db_session.scalar(select(TournamentPlayer).where(
        TournamentPlayer.tournament_id == uuid.UUID(plain_tid)))
    assert tp.confirmed_at is not None


async def _pay_tournament_player(client, db_session, ah, monkeypatch, *, payment):
    tid, token = await make_mail_tournament(client, ah, capacity=5, payment=payment)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    r = await client.post(f"/signup-confirmations/{mail['confirmations'][-1]['token']}")
    assert r.status_code == 200
    tp = (await db_session.execute(select(TournamentPlayer))).scalar_one()
    tp.confirmed_at = datetime.now(timezone.utc) - timedelta(days=8)  # overdue at 7
    await db_session.commit()
    return tid, tp


async def test_payment_status_lists_and_computes_overdue(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, tp = await _pay_tournament_player(
        client, db_session, ah, monkeypatch, payment=True)
    status = (await client.get(f"/tournaments/{tid}/payment-status", headers=ah)).json()
    assert status[0]["tp_id"] == str(tp.id)
    assert status[0]["username"] == "Anna"
    assert status[0]["paid"] is False and status[0]["overdue"] is True
    assert status[0]["confirmed_at"] is not None
    r = await client.patch(f"/tournaments/{tid}/players/{tp.id}/paid", headers=ah,
                           json={"paid": True})
    assert r.status_code == 200 and r.json()["paid"] is True
    status = (await client.get(f"/tournaments/{tid}/payment-status", headers=ah)).json()
    assert status[0]["paid"] is True and status[0]["overdue"] is False
    missing = await client.patch(f"/tournaments/{tid}/players/{uuid.uuid4()}/paid",
                                 headers=ah, json={"paid": True})
    assert missing.status_code == 404


async def test_overdue_needs_payment_enabled(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await _pay_tournament_player(
        client, db_session, ah, monkeypatch, payment=False)
    status = (await client.get(f"/tournaments/{tid}/payment-status", headers=ah)).json()
    assert status[0]["paid"] is False and status[0]["overdue"] is False


async def test_payment_status_is_manager_only(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)
    headers = await _confirmed_account(client, db_session, "Player", "that@example.com")
    get = await client.get(f"/tournaments/{tid}/payment-status", headers=headers)
    assert get.status_code == 403
    patch = await client.patch(f"/tournaments/{tid}/players/{uuid.uuid4()}/paid",
                               headers=headers, json={"paid": True})
    assert patch.status_code == 403


async def _full_event_with_queue(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah, capacity=1)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)                       # Anna takes the seat
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    await staged(client, tid, token, username="Carla", email="carla@example.com")
    return ah, tid, mail


async def test_waitlist_lists_positions_fifo(client, db_session, monkeypatch):
    ah, tid, _ = await _full_event_with_queue(client, monkeypatch)
    now = datetime.now(timezone.utc)
    rows = {r.username: r for r in (await db_session.execute(select(PendingSignup).where(
        PendingSignup.tournament_id == uuid.UUID(tid)))).scalars().all()}
    rows["Bea"].created_at = now - timedelta(minutes=2)
    rows["Carla"].created_at = now - timedelta(minutes=1)
    await db_session.commit()
    r = await client.get(f"/tournaments/{tid}/waitlist", headers=ah)
    assert r.status_code == 200
    entries = r.json()
    assert [(w["username"], w["position"]) for w in entries] == [("Bea", 1), ("Carla", 2)]
    assert set(entries[0]) == {"id", "username", "email", "position", "created_at"}


async def test_waitlist_is_manager_only(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah, capacity=1)
    fake_mail(monkeypatch)
    headers = await _confirmed_account(client, db_session, "Player", "that@example.com")
    r = await client.get(f"/tournaments/{tid}/waitlist", headers=headers)
    assert r.status_code == 403


async def test_pending_list_excludes_waitlisted(client, monkeypatch):
    ah, tid, _ = await _full_event_with_queue(client, monkeypatch)
    r = await client.get(f"/tournaments/{tid}/pending-signups", headers=ah)
    assert r.status_code == 200
    assert [p["username"] for p in r.json()] == ["Anna"]


async def test_admin_delete_of_waitlisted_promotes_nothing(
    client, db_session, monkeypatch
):
    ah, tid, mail = await _full_event_with_queue(client, monkeypatch)
    bea = await db_session.scalar(select(PendingSignup).where(
        PendingSignup.username_key == "bea"))
    counts = (len(mail["confirmations"]), len(mail["waitlisted"]),
              len(mail["completions"]))
    r = await client.delete(f"/tournaments/{tid}/pending-signups/{bea.id}", headers=ah)
    assert r.status_code == 204
    await waitlist.run_sweep(db_session)
    db_session.expire_all()
    assert await db_session.scalar(select(PendingSignup).where(
        PendingSignup.username_key == "bea")) is None
    carla = await db_session.scalar(select(PendingSignup).where(
        PendingSignup.username_key == "carla"))
    assert carla.state == WAITLISTED and carla.expires_at is None
    assert (len(mail["confirmations"]), len(mail["waitlisted"]),
            len(mail["completions"])) == counts
