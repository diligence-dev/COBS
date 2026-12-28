from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.models.pending import CONFIRMING, PendingSignup
from cobs.models.tournament import Tournament, TournamentPlayer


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
