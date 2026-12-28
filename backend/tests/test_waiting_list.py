import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from cobs.logic import pending
from cobs.logic.waitlist import reserved_seats, seat_free
from cobs.models.area import Area
from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import Tournament, TournamentPlayer
from cobs.models.user import User
from tests.casual_helpers import admin_headers
from tests.conftest import PW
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
