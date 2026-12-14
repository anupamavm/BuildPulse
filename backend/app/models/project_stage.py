
from datetime import date

from sqlalchemy import Date, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class ProjectStage(Base):
    __tablename__ = "project_stages"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)

    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    sequence: Mapped[int] = mapped_column(Integer, nullable=False)

    activities: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    completion_criteria: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    # Completion criteria confirmed as met, through PM review of AI
    # assessments or ticked manually. Drives the stage's progress.
    criteria_met: Mapped[list] = mapped_column(
        JSON,
        nullable=False,
        default=list,
    )

    # Planned working duration. Also weights the stage in project progress.
    duration_days: Mapped[int | None] = mapped_column(Integer, nullable=True)

    planned_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    planned_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="planned",
    )

    project = relationship("Project", back_populates="stages")
