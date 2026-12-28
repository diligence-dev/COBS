import uuid

from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import Tournament, TournamentPlayer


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
