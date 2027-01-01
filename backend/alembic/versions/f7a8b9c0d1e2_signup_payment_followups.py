"""signup and payment follow-ups

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2027-01-01 10:00:00.000000

"""
from typing import Sequence, Union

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


def downgrade() -> None:
    op.execute(
        "UPDATE tournaments SET payment_deadline_hours = payment_deadline_hours / 24 "
        "WHERE payment_deadline_hours IS NOT NULL"
    )
    op.alter_column(
        "tournaments",
        "payment_deadline_hours",
        new_column_name="payment_deadline_days",
    )
