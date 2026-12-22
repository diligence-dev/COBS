"""add pending signups, user email columns and tournament mail settings

Revision ID: b3c4d5e6f7a8
Revises: f4b7d1c9a2e3
Create Date: 2026-12-22 10:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "b3c4d5e6f7a8"
down_revision: Union[str, Sequence[str], None] = "f4b7d1c9a2e3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("email", sa.String(length=254), nullable=True))
    op.add_column(
        "users",
        sa.Column("email_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.add_column(
        "tournaments",
        sa.Column(
            "require_email", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column(
            "confirm_expiry_hours",
            sa.Integer(),
            nullable=False,
            server_default="48",
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column("mail_host", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("mail_port", sa.Integer(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("mail_username", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("mail_password_enc", sa.Text(), nullable=True),
    )

    op.create_table(
        "pending_signups",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tournament_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("username", sa.String(length=50), nullable=False),
        sa.Column("username_key", sa.String(length=50), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("first_name", sa.String(length=100), nullable=True),
        sa.Column("last_name", sa.String(length=100), nullable=True),
        sa.Column("email", sa.String(length=254), nullable=False),
        sa.Column(
            "answers",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'::json"),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["tournament_id"], ["tournaments.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "tournament_id", "username_key", name="uq_pending_tournament_username"
        ),
    )
    op.create_index(
        "ix_pending_signups_tournament_id",
        "pending_signups",
        ["tournament_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_pending_signups_tournament_id", table_name="pending_signups")
    op.drop_table("pending_signups")

    op.drop_column("tournaments", "mail_password_enc")
    op.drop_column("tournaments", "mail_username")
    op.drop_column("tournaments", "mail_port")
    op.drop_column("tournaments", "mail_host")
    op.drop_column("tournaments", "confirm_expiry_hours")
    op.drop_column("tournaments", "require_email")

    op.drop_column("users", "email_confirmed_at")
    op.drop_column("users", "email")
