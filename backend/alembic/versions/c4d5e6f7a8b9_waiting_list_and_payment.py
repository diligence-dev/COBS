"""add waiting list and payment columns

Revision ID: c4d5e6f7a8b9
Revises: b3c4d5e6f7a8
Create Date: 2026-12-28 10:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "c4d5e6f7a8b9"
down_revision: Union[str, Sequence[str], None] = "b3c4d5e6f7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "tournaments",
        sa.Column("capacity", sa.Integer(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column(
            "payment_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column("payment_deadline_days", sa.Integer(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("payment_info_de", sa.Text(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("payment_info_en", sa.Text(), nullable=True),
    )

    op.add_column(
        "pending_signups",
        sa.Column(
            "state",
            sa.String(length=16),
            nullable=False,
            server_default="CONFIRMING",
        ),
    )
    op.alter_column("pending_signups", "expires_at", nullable=True)

    op.add_column(
        "tournament_players",
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "tournament_players",
        sa.Column(
            "paid",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("tournament_players", "paid")
    op.drop_column("tournament_players", "confirmed_at")

    op.alter_column("pending_signups", "expires_at", nullable=False)
    op.drop_column("pending_signups", "state")

    op.drop_column("tournaments", "payment_info_en")
    op.drop_column("tournaments", "payment_info_de")
    op.drop_column("tournaments", "payment_deadline_days")
    op.drop_column("tournaments", "payment_enabled")
    op.drop_column("tournaments", "capacity")
