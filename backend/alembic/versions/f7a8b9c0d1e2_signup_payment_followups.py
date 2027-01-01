"""signup and payment follow-ups

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2027-01-01 10:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "f7a8b9c0d1e2"
down_revision: Union[str, Sequence[str], None] = "e6f7a8b9c0d1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "tournaments",
        "payment_deadline_days",
        new_column_name="payment_deadline_hours",
    )
    op.execute(
        "UPDATE tournaments SET payment_deadline_hours = payment_deadline_hours * 24 "
        "WHERE payment_deadline_hours IS NOT NULL"
    )
    op.add_column(
        "tournament_players",
        sa.Column("payment_reminder_deadline", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column(
            "last_chance_hours", sa.Integer(), nullable=False, server_default="6"
        ),
    )
    op.add_column(
        "pending_signups",
        sa.Column("last_chance_sent_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("pending_signups", "last_chance_sent_at")
    op.drop_column("tournaments", "last_chance_hours")
    op.drop_column("tournament_players", "payment_reminder_deadline")
    op.execute(
        "UPDATE tournaments SET payment_deadline_hours = payment_deadline_hours / 24 "
        "WHERE payment_deadline_hours IS NOT NULL"
    )
    op.alter_column(
        "tournaments",
        "payment_deadline_hours",
        new_column_name="payment_deadline_days",
    )
