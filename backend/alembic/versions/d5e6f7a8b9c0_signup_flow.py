"""add unified signup flow columns

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2026-12-30 10:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "d5e6f7a8b9c0"
down_revision: Union[str, Sequence[str], None] = "c4d5e6f7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "tournaments",
        sa.Column(
            "signup_flow_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column("completion_subject", sa.Text(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("completion_body", sa.Text(), nullable=True),
    )
    op.drop_column("tournaments", "require_email")
    op.drop_column("tournaments", "payment_enabled")
    op.drop_column("tournaments", "payment_info_de")
    op.drop_column("tournaments", "payment_info_en")

    op.add_column(
        "tournament_signup_questions",
        sa.Column("system_key", sa.String(length=20), nullable=True),
    )
    op.create_unique_constraint(
        "uq_signup_question_system_key",
        "tournament_signup_questions",
        ["tournament_id", "system_key"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "uq_signup_question_system_key",
        "tournament_signup_questions",
        type_="unique",
    )
    op.drop_column("tournament_signup_questions", "system_key")

    op.drop_column("tournaments", "completion_body")
    op.drop_column("tournaments", "completion_subject")
    op.drop_column("tournaments", "signup_flow_enabled")

    op.add_column(
        "tournaments",
        sa.Column(
            "require_email", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column(
            "payment_enabled", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    op.add_column(
        "tournaments",
        sa.Column("payment_info_de", sa.Text(), nullable=True),
    )
    op.add_column(
        "tournaments",
        sa.Column("payment_info_en", sa.Text(), nullable=True),
    )
