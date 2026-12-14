
from datetime import date, datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    computed_field,
    model_validator,
)

from app.models.project import ProjectStatus, ProjectType


class ProjectStageCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=3000)

    sequence: int = Field(ge=1)

    activities: list[str] = Field(default_factory=list)
    completion_criteria: list[str] = Field(default_factory=list)

    duration_days: int | None = Field(default=None, ge=1, le=3650)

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
    criteria_met: list[str] = Field(default_factory=list)
    duration_days: int | None = None
    planned_start_date: date | None
    planned_end_date: date | None
    status: str

    @computed_field
    @property
    def progress_percent(self) -> int:
        return stage_progress_percent(
            self.status,
            self.completion_criteria,
            self.criteria_met,
        )


def stage_progress_percent(
    status: str,
    completion_criteria: list[str],
    criteria_met: list[str] | None,
) -> int:
    """Stage progress from its own completion criteria, not guessed figures."""
    if status == "completed":
        return 100

    if not completion_criteria:
        return 0

    met = set(criteria_met or [])
    done = sum(1 for criterion in completion_criteria if criterion in met)

    # A stage is only 100% once it is marked completed.
    return min(99, round(100 * done / len(completion_criteria)))


class ProjectStageUpdate(BaseModel):
    status: str | None = Field(
        default=None,
        pattern="^(planned|in_progress|completed)$",
    )
    criteria_met: list[str] | None = None


class ProjectBaselinePhotoRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str
    content_type: str
    size_bytes: int
    description: str | None
    created_at: datetime


class ProjectMaterialPlan(BaseModel):
    """A material to order for the new project (usually from its template)."""

    material_id: int
    quantity: float = Field(gt=0, le=1_000_000_000)
    # Sequence of the stage it is needed for; its planned start is the
    # needed-on-site date.
    stage_sequence: int | None = Field(default=None, ge=1)
    notes: str | None = Field(default=None, max_length=2000)


class ProjectCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(
        min_length=2,
        max_length=40,
        pattern=r"^[A-Za-z0-9_-]+$",
    )

    # Pick a client record, or type a name for a one-off client.
    client_id: int | None = None
    client_name: str | None = Field(default=None, max_length=160)
    location: str = Field(min_length=2, max_length=240)

    project_type: ProjectType

    start_date: date
    expected_completion_date: date | None = None

    description: str | None = Field(default=None, max_length=5000)

    stages: list[ProjectStageCreate] = Field(min_length=1)

    # Supervisors and employees to assign straight away. At least one
    # supervisor is required (a supervisor creating it is added for them).
    member_ids: list[int] = Field(default_factory=list, max_length=200)

    # Planned material orders to create with the project.
    materials: list[ProjectMaterialPlan] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def validate_dates_and_stages(self):
        if self.client_id is None and len((self.client_name or "").strip()) < 2:
            raise ValueError("Choose a client or enter the client name.")

        if (
            self.expected_completion_date
            and self.expected_completion_date < self.start_date
        ):
            raise ValueError("Completion date cannot be before start date.")

        sequences = [stage.sequence for stage in self.stages]

        if len(sequences) != len(set(sequences)):
            raise ValueError("Stage sequence numbers must be unique.")

        for item in self.materials:
            if item.stage_sequence is not None and item.stage_sequence not in sequences:
                raise ValueError("A material is linked to a stage that is not in the plan.")

        return self


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    client_id: int | None = None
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
    client_id: int | None = None
    created_by_id: int | None = None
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

    @computed_field
    @property
    def progress_percent(self) -> int:
        """Stage progress weighted by planned duration (1 day if unknown)."""
        if not self.stages:
            return 0

        total = sum(stage.duration_days or 1 for stage in self.stages)
        weighted = sum(
            (stage.duration_days or 1) * stage.progress_percent
            for stage in self.stages
        )

        return round(weighted / total)
