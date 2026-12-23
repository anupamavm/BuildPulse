
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    JSON,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class ReportStageAssessment(Base):
    __tablename__ = "report_stage_assessments"
    __table_args__ = (
        UniqueConstraint(
            "report_id",
            "predicted_stage_id",
            name="uq_report_predicted_stage",
        ),
        CheckConstraint(
            "confidence_score IS NULL OR "
            "(confidence_score >= 0 AND confidence_score <= 1)",
            name="ck_stage_assessment_confidence",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True, index=True)

    report_id: Mapped[int] = mapped_column(
        ForeignKey("daily_reports.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    predicted_stage_id: Mapped[int] = mapped_column(
        ForeignKey("project_stages.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )

    confirmed_stage_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_stages.id", ondelete="RESTRICT"),
        nullable=True,
    )

    confidence_score: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
    )

    observations: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    progress_observations: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    evidence_media_ids: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    # Completion criteria of the predicted stage that the evidence shows met.
    criteria_met: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    # Planned activities of the predicted stage that the evidence shows
    # were worked on (copied from the stage). Counted once confirmed.
    activities_seen: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
        server_default=text("'[]'"),
    )

    # "in_progress" or "completed", as suggested by the AI.
    suggested_status: Mapped[str | None] = mapped_column(
        String(20),
        nullable=True,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="pending",
        server_default="pending",
    )

    review_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    report: Mapped["DailyReport"] = relationship(
        back_populates="stage_assessments",
    )

    predicted_stage: Mapped["ProjectStage"] = relationship(
        "ProjectStage",
        foreign_keys=[predicted_stage_id],
    )

    confirmed_stage: Mapped["ProjectStage | None"] = relationship(
        "ProjectStage",
        foreign_keys=[confirmed_stage_id],
    )
