from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ProjectTemplate(Base):
    """A reusable construction plan that admins maintain."""

    __tablename__ = "project_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Stable identifier used by the API and the project wizard.
    key: Mapped[str] = mapped_column(String(60), nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    project_type: Mapped[str] = mapped_column(String(30), nullable=False, default="other")
    # [{name, duration_days, description, activities[], completion_criteria[]}]
    stages: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    # Materials a project from this template usually needs. Each becomes a
    # planned material order, linked to the stage with the same name:
    # [{material_id, quantity, stage_name, notes}]
    materials: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list, server_default=text("'[]'")
    )

    # Seeded from app/services/project_templates.py; can be reset to that.
    is_builtin: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Deleted templates are hidden, not removed, so seeding won't restore them.
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
