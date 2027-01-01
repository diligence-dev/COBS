import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from cobs.logic import mail as mail_module
from cobs.models.tournament import Tournament, TournamentPlayer
from tests.casual_helpers import admin_headers
from tests.mail_helpers import fake_mail, make_mail_tournament, staged


async def _overdue_pair(client, db_session, monkeypatch):
    """Two confirmed, unpaid players nine days past a 168-hour deadline."""
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    await staged(client, tid, token, username="Bea", email="bea@example.com")
    for entry in mail["confirmations"][:2]:
        r = await client.post(f"/signup-confirmations/{entry['token']}")
        assert r.status_code == 200, r.text
    now = datetime.now(timezone.utc)
    tid_uuid = uuid.UUID(tid)
    tournament = await db_session.get(Tournament, tid_uuid)
    tournament.payment_deadline_hours = 168
    players = (await db_session.execute(
        select(TournamentPlayer)
        .where(TournamentPlayer.tournament_id == tid_uuid)
        .options(selectinload(TournamentPlayer.user))
    )).scalars().all()
    for player in players:
        player.confirmed_at = now - timedelta(days=9)
    await db_session.commit()
    return ah, tid, mail, players, now


async def test_payment_reminder_mails_only_overdue_unpaid_players(client, db_session, monkeypatch):
    ah, tid, mail, players, now = await _overdue_pair(client, db_session, monkeypatch)
    next(p for p in players if p.user.username == "Bea").paid = True
    await db_session.commit()

    resp = await client.post(
        f"/tournaments/{tid}/payment-reminder", json={"deadline_hours": 48}, headers=ah
    )

    assert resp.status_code == 200, resp.text
    assert resp.json() == {"sent": 1, "failed": []}
    sent = mail["completions"][-1]
    assert sent["to"] == "anna@example.com"
    assert abs((sent["pay_deadline"] - (now + timedelta(hours=48))).total_seconds()) < 60
    by_name = {p.user.username: p for p in players}
    for player in players:
        await db_session.refresh(player)
    assert by_name["Anna"].payment_reminder_deadline is not None
    assert by_name["Bea"].payment_reminder_deadline is None


async def test_payment_reminder_failure_keeps_deadline_and_lists_address(client, db_session, monkeypatch):
    ah, tid, mail, players, now = await _overdue_pair(client, db_session, monkeypatch)
    real_send = mail_module.send_completion

    async def failing_send(tournament, *, to, **kwargs):
        if to == "bea@example.com":
            raise RuntimeError("smtp down")
        await real_send(tournament, to=to, **kwargs)

    monkeypatch.setattr(mail_module, "send_completion", failing_send)

    resp = await client.post(
        f"/tournaments/{tid}/payment-reminder", json={"deadline_hours": 48}, headers=ah
    )

    assert resp.status_code == 200, resp.text
    assert resp.json() == {"sent": 1, "failed": [{"username": "Bea", "email": "bea@example.com"}]}
    by_name = {p.user.username: p for p in players}
    for player in players:
        await db_session.refresh(player)
    assert by_name["Anna"].payment_reminder_deadline is not None
    assert by_name["Bea"].payment_reminder_deadline is None
    assert mail["completions"][-1]["to"] == "anna@example.com"


async def test_payment_reminder_remarks_overoverdue_players(client, db_session, monkeypatch):
    ah, tid, mail, players, now = await _overdue_pair(client, db_session, monkeypatch)
    next(p for p in players if p.user.username == "Anna").payment_reminder_deadline = now - timedelta(days=1)
    await db_session.commit()

    resp = await client.post(
        f"/tournaments/{tid}/payment-reminder", json={"deadline_hours": 48}, headers=ah
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["sent"] == 2
    status = (await client.get(f"/tournaments/{tid}/payment-status", headers=ah)).json()
    anna = next(entry for entry in status if entry["username"] == "Anna")
    assert anna["overdue"] is True
    assert anna["overoverdue"] is False
    assert abs((datetime.fromisoformat(anna["deadline"]) - (now + timedelta(hours=48))).total_seconds()) < 60


async def test_payment_status_reports_overoverdue_and_latest_deadline(client, db_session, monkeypatch):
    ah, tid, mail, players, now = await _overdue_pair(client, db_session, monkeypatch)
    next(p for p in players if p.user.username == "Anna").payment_reminder_deadline = now - timedelta(days=1)
    await db_session.commit()

    status = (await client.get(f"/tournaments/{tid}/payment-status", headers=ah)).json()

    by_name = {entry["username"]: entry for entry in status}
    assert by_name["Anna"]["overdue"] is True and by_name["Anna"]["overoverdue"] is True
    assert by_name["Anna"]["deadline"] is not None
    assert by_name["Bea"]["overdue"] is True and by_name["Bea"]["overoverdue"] is False
    bea_deadline = datetime.fromisoformat(by_name["Bea"]["deadline"])
    bea_confirmed = datetime.fromisoformat(by_name["Bea"]["confirmed_at"])
    assert bea_deadline - bea_confirmed == timedelta(hours=168)
