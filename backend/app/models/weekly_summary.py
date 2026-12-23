from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class WeeklySummary(Base):
    """AI-written progress summary of one project week (Monday to Sunday)."""

    __tablename__ = "weekly_summaries"
    __table_args__ = (
        UniqueConstraint("project_id", "week_start", name="uq_weekly_summary_project_week"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)

    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Always a Monday.
    week_start: Mapped[date] = mapped_column(Date, nullable=False)

    # summary, progress, issues, risks, next_week_focus (see services/insights).
    content: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    # How many daily reports the summary was written from.
    report_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    generated_by: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # Set when someone edits the AI text by hand.
    edited_by: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # Latest sending to the client (sending again overwrites these).
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sent_to: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
