import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from cobs.logic import mail as mail_module
from cobs.logic import waitlist
from cobs.models.draft import Draft
from cobs.models.pending import PendingSignup
from cobs.models.tournament import Tournament
from tests.casual_helpers import admin_headers
from tests.mail_helpers import fake_mail, make_mail_tournament, staged


async def _one_pending(client, db_session, monkeypatch, *, hours_left: timedelta):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)  # expiry 48h, last chance 6h
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    row = await db_session.scalar(select(PendingSignup).where(PendingSignup.username_key == "anna"))
    original = dict(mail["confirmations"][0])
    row.expires_at = datetime.now(timezone.utc) + hours_left
    await db_session.commit()
    return ah, tid, mail, row, original


async def test_last_chance_mail_sends_once_inside_the_window(client, db_session, monkeypatch):
    ah, tid, mail, row, original = await _one_pending(client, db_session, monkeypatch, hours_left=timedelta(hours=3))

    await waitlist.run_sweep(db_session)

    assert len(mail["confirmations"]) == 2
    reminder = mail["confirmations"][1]
    assert reminder["to"] == "anna@example.com"
    assert reminder["token"] == original["token"]
    assert reminder["expires_at"] == row.expires_at
    await db_session.refresh(row)
    assert row.last_chance_sent_at is not None

    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 2


async def test_last_chance_mail_waits_until_the_window(client, db_session, monkeypatch):
    ah, tid, mail, row, original = await _one_pending(client, db_session, monkeypatch, hours_left=timedelta(hours=7))

    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 1
    assert row.last_chance_sent_at is None

    row.expires_at = datetime.now(timezone.utc) + timedelta(hours=5)
    await db_session.commit()
    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 2


async def test_last_chance_mail_skips_flow_off_and_closed_registration(client, db_session, monkeypatch):
    ah, tid, mail, row, original = await _one_pending(client, db_session, monkeypatch, hours_left=timedelta(hours=3))
    tournament = await db_session.get(Tournament, uuid.UUID(tid))
    tournament.signup_flow_enabled = False
    await db_session.commit()
    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 1

    tournament.signup_flow_enabled = True
    db_session.add(Draft(tournament_id=uuid.UUID(tid), round_number=1))
    await db_session.commit()
    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 1
    assert row.last_chance_sent_at is None


async def test_last_chance_mail_retries_after_a_failure(client, db_session, monkeypatch):
    ah, tid, mail, row, original = await _one_pending(client, db_session, monkeypatch, hours_left=timedelta(hours=3))
    real_send = mail_module.send_confirmation
    calls = 0

    async def failing_send(tournament, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("smtp down")
        await real_send(tournament, **kwargs)

    monkeypatch.setattr(mail_module, "send_confirmation", failing_send)

    await waitlist.run_sweep(db_session)
    assert row.last_chance_sent_at is None

    await waitlist.run_sweep(db_session)
    assert len(mail["confirmations"]) == 2
    await db_session.refresh(row)
    assert row.last_chance_sent_at is not None
