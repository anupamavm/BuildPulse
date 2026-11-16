
from datetime import date, datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)

from app.models.project import ProjectStatus, ProjectType


class ProjectCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(
        min_length=2,
        max_length=40,
        pattern=r"^[A-Za-z0-9_-]+$",
    )
    client_name: str = Field(min_length=2, max_length=160)
    location: str = Field(min_length=2, max_length=240)

    project_type: ProjectType

    start_date: date
    expected_completion_date: date | None = None

    description: str | None = Field(
        default=None,
        max_length=5000,
    )

    @model_validator(mode="after")
    def validate_dates(self):
        if (
            self.expected_completion_date
            and self.expected_completion_date < self.start_date
        ):
            raise ValueError(
                "Completion date cannot be before start date."
            )

        return self


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    client_name: str | None = Field(default=None, min_length=2, max_length=160)
    location: str | None = Field(default=None, min_length=2, max_length=240)

    project_type: ProjectType | None = None
    start_date: date | None = None
    expected_completion_date: date | None = None
    status: ProjectStatus | None = None
    description: str | None = Field(default=None, max_length=5000)


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    code: str
    client_name: str
    location: str
    project_type: ProjectType
    start_date: date
    expected_completion_date: date | None
    status: ProjectStatus
    description: str | None
    created_at: datetime
    updated_at: datetime
