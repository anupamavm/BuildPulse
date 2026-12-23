"""Weekly summary editing and sending to the client.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-23 15:00:00.000000+00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0005'
down_revision: Union[str, None] = '0004'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('weekly_summaries', sa.Column('edited_by', sa.String(length=120), nullable=True))
    op.add_column('weekly_summaries', sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('weekly_summaries', sa.Column('sent_by', sa.String(length=120), nullable=True))
    op.add_column('weekly_summaries', sa.Column('sent_to', sa.JSON(), server_default=sa.text("'[]'"), nullable=False))


def downgrade() -> None:
    op.drop_column('weekly_summaries', 'sent_to')
    op.drop_column('weekly_summaries', 'sent_by')
    op.drop_column('weekly_summaries', 'sent_at')
    op.drop_column('weekly_summaries', 'edited_by')
