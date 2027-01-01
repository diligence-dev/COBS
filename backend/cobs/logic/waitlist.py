import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.logic import mail
from cobs.logic.players import registration_open
from cobs.logic.signup_links import signup_token
from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import Tournament, TournamentPlayer

logger = logging.getLogger(__name__)


async def reserved_seats(db: AsyncSession, tournament_id: UUID) -> int:
    now = datetime.now(timezone.utc)
    players = await db.scalar(
        select(func.count()).where(
            TournamentPlayer.tournament_id == tournament_id,
            TournamentPlayer.dropped.is_(False),
        )
    )
    confirming = await db.scalar(
        select(func.count()).where(
            PendingSignup.tournament_id == tournament_id,
            PendingSignup.state == CONFIRMING,
            PendingSignup.expires_at > now,
        )
    )
    return players + confirming


async def seat_free(db: AsyncSession, tournament: Tournament) -> bool:
    if tournament.capacity is None:
        return True
    return await reserved_seats(db, tournament.id) < tournament.capacity


async def promote(db: AsyncSession, tournament: Tournament) -> int:
    if tournament.capacity is None:
        return 0
    free = tournament.capacity - await reserved_seats(db, tournament.id)
    if free <= 0:
        return 0
    rows = (
        await db.execute(
            select(PendingSignup)
            .where(
                PendingSignup.tournament_id == tournament.id,
                PendingSignup.state == WAITLISTED,
            )
            .order_by(PendingSignup.created_at)
            .limit(free)
        )
    ).scalars().all()
    expires_at = datetime.now(timezone.utc) + timedelta(
        hours=tournament.confirm_expiry_hours
    )
    for row in rows:
        row.state = CONFIRMING
        row.expires_at = expires_at
    for row in rows:
        await mail.send_confirmation(
            tournament,
            to=row.email,
            username=row.username,
            token=signup_token(row.id, row.email),
            expires_at=expires_at,
        )
    await db.flush()
    return len(rows)


async def run_sweep(db: AsyncSession) -> None:
    # Local import: pending imports waitlist for seat_free.
    from cobs.logic import pending

    # WAITLISTED rows are never deleted, so collecting their tournaments
    # before the expiry sweep yields the same set.
    tournament_ids = (
        await db.execute(
            select(PendingSignup.tournament_id)
            .where(PendingSignup.state == WAITLISTED)
            .distinct()
        )
    ).scalars().all()
    await pending.delete_expired(db)
    await pending.send_last_chance(db)
    await db.commit()
    for tournament_id in tournament_ids:
        try:
            tournament = await db.get(Tournament, tournament_id)
            if (
                tournament is None
                or not tournament.signup_flow_enabled
                or tournament.capacity is None
            ):
                continue
            if not await registration_open(db, tournament):
                continue
            if not await seat_free(db, tournament):
                continue
            await promote(db, tournament)
            await db.commit()
        except Exception:
            await db.rollback()
            logger.exception(
                "Waiting list promotion failed for tournament %s", tournament_id
            )
