"""add signup questions and answers

Revision ID: e8f1a2b3c4d5
Revises: a6c3e9f1d2b8
Create Date: 2026-12-17 10:00:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "e8f1a2b3c4d5"
down_revision: Union[str, Sequence[str], None] = "a6c3e9f1d2b8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tournament_signup_questions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tournament_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("text", sa.String(length=200), nullable=False),
        sa.ForeignKeyConstraint(
            ["tournament_id"], ["tournaments.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "tournament_signup_answers",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("question_id", sa.Uuid(), nullable=False),
        sa.Column("tournament_player_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["question_id"], ["tournament_signup_questions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["tournament_player_id"], ["tournament_players.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "question_id", "tournament_player_id", name="uq_signup_answer"
        ),
    )


def downgrade() -> None:
    op.drop_table("tournament_signup_answers")
    op.drop_table("tournament_signup_questions")
