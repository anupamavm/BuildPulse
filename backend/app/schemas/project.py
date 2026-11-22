
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.project import ProjectStatus, ProjectType


class ProjectStageCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=3000)

    sequence: int = Field(ge=1)

    activities: list[str] = Field(default_factory=list)
    completion_criteria: list[str] = Field(default_factory=list)

    planned_start_date: date | None = None
    planned_end_date: date | None = None

    @model_validator(mode="after")
    def validate_dates(self):
        if (
            self.planned_start_date
            and self.planned_end_date
            and self.planned_end_date < self.planned_start_date
        ):
            raise ValueError("Stage end date cannot be before its start date.")

        return self


class ProjectStageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    sequence: int
    activities: list[str]
    completion_criteria: list[str]
    planned_start_date: date | None
    planned_end_date: date | None
    status: str


class ProjectBaselinePhotoRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str
    content_type: str
    size_bytes: int
    description: str | None
    created_at: datetime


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

    description: str | None = Field(default=None, max_length=5000)

    stages: list[ProjectStageCreate] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_dates_and_stages(self):
        if (
            self.expected_completion_date
            and self.expected_completion_date < self.start_date
        ):
            raise ValueError("Completion date cannot be before start date.")

        sequences = [stage.sequence for stage in self.stages]

        if len(sequences) != len(set(sequences)):
            raise ValueError("Stage sequence numbers must be unique.")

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

    stages: list[ProjectStageRead] = Field(default_factory=list)
    baseline_photos: list[ProjectBaselinePhotoRead] = Field(default_factory=list)
