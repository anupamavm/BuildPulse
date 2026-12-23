"""AI weekly progress summaries per project (Phase 3).

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-23 09:00:00.000000+00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0003'
down_revision: Union[str, None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('weekly_summaries',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('project_id', sa.Integer(), nullable=False),
    sa.Column('week_start', sa.Date(), nullable=False),
    sa.Column('content', sa.JSON(), nullable=False),
    sa.Column('report_count', sa.Integer(), nullable=False),
    sa.Column('generated_by', sa.String(length=120), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('project_id', 'week_start', name='uq_weekly_summary_project_week')
    )
    op.create_index(op.f('ix_weekly_summaries_id'), 'weekly_summaries', ['id'], unique=False)
    op.create_index(op.f('ix_weekly_summaries_project_id'), 'weekly_summaries', ['project_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_weekly_summaries_project_id'), table_name='weekly_summaries')
    op.drop_index(op.f('ix_weekly_summaries_id'), table_name='weekly_summaries')
    op.drop_table('weekly_summaries')
