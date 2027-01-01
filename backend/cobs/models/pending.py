import uuid
from datetime import datetime, timezone

import sqlalchemy as sa
from sqlalchemy import JSON, ForeignKey, String, TypeDecorator, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from cobs.models.base import Base, TimestampMixin

WAITLISTED = "WAITLISTED"
CONFIRMING = "CONFIRMING"


class UtcDateTime(TypeDecorator):
    """DateTime that stores UTC and returns timezone-aware values.

    SQLite drops the timezone on retrieval; this normalizes both directions.
    """

    impl = sa.DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value

    def process_result_value(self, value: datetime | None, dialect) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


class PendingSignup(TimestampMixin, Base):
    __tablename__ = "pending_signups"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tournament_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    username: Mapped[str] = mapped_column(String(50), nullable=False)
    username_key: Mapped[str] = mapped_column(String(50), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    first_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    last_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    answers: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    state: Mapped[str] = mapped_column(
        String(16), default=CONFIRMING, server_default=CONFIRMING
    )
    expires_at: Mapped[datetime | None] = mapped_column(UtcDateTime, nullable=True)
    last_chance_sent_at: Mapped[datetime | None] = mapped_column(
        UtcDateTime, nullable=True
    )

    __table_args__ = (
        UniqueConstraint(
            "tournament_id", "username_key", name="uq_pending_tournament_username"
        ),
    )
