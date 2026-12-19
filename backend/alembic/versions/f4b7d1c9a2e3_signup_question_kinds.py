"""signup question kinds, bilingual texts, help texts, required flag, options

Revision ID: f4b7d1c9a2e3
Revises: e8f1a2b3c4d5
Create Date: 2026-12-17 12:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "f4b7d1c9a2e3"
down_revision: Union[str, Sequence[str], None] = "e8f1a2b3c4d5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "tournament_signup_questions",
        sa.Column(
            "kind", sa.String(length=20), nullable=False, server_default="text"
        ),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column(
            "text_de", sa.String(length=200), nullable=False, server_default=""
        ),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column(
            "text_en", sa.String(length=200), nullable=False, server_default=""
        ),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column("help_de", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column("help_en", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column("required", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "tournament_signup_questions",
        sa.Column(
            "options",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'::json"),
        ),
    )
    # Keep the existing wording as the German text before the old column goes.
    op.execute("UPDATE tournament_signup_questions SET text_de = text")
    op.drop_column("tournament_signup_questions", "text")


def downgrade() -> None:
    op.add_column(
        "tournament_signup_questions",
        sa.Column(
            "text", sa.String(length=200), nullable=False, server_default=""
        ),
    )
    op.execute("UPDATE tournament_signup_questions SET text = text_de")
    op.drop_column("tournament_signup_questions", "options")
    op.drop_column("tournament_signup_questions", "required")
    op.drop_column("tournament_signup_questions", "help_en")
    op.drop_column("tournament_signup_questions", "help_de")
    op.drop_column("tournament_signup_questions", "text_en")
    op.drop_column("tournament_signup_questions", "text_de")
    op.drop_column("tournament_signup_questions", "kind")
