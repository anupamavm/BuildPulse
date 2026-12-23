
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field

from app.models.report import MediaKind, ReportStatus


class ReportContent(BaseModel):
    summary: str = ""
    work_completed: list[str] = Field(default_factory=list)
    workforce: list[str] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)
    materials: list[str] = Field(default_factory=list)
    delays_and_issues: list[str] = Field(default_factory=list)
    safety_observations: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)


class ReportCreate(BaseModel):
    report_date: date
    # Defaults to the signed-in user's name.
    author_name: str | None = Field(default=None, max_length=120)
    weather: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=20000)


class ReportUpdate(BaseModel):
    author_name: str | None = Field(default=None, min_length=2, max_length=120)
    weather: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=20000)
    content: ReportContent | None = None


class ApproveRequest(BaseModel):
    # Ignored: the signed-in user is recorded. Kept for older clients.
    approved_by: str | None = Field(default=None, max_length=120)


class SubmitRequest(BaseModel):
    submitted_by: str | None = Field(default=None, max_length=120)


class ReturnRequest(BaseModel):
    returned_by: str | None = Field(default=None, max_length=120)
    comment: str = Field(min_length=2, max_length=5000)


class StageSummaryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    sequence: int
    status: str
    completion_criteria: list[str] = Field(default_factory=list)
    criteria_met: list[str] = Field(default_factory=list)


class StageAssessmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    predicted_stage_id: int
    confirmed_stage_id: int | None
    predicted_stage: StageSummaryRead
    confirmed_stage: StageSummaryRead | None = None

    confidence_score: float | None
    observations: list[str] = Field(default_factory=list)
    progress_observations: list[str] = Field(default_factory=list)
    evidence_media_ids: list[int] = Field(default_factory=list)
    criteria_met: list[str] = Field(default_factory=list)
    activities_seen: list[str] = Field(default_factory=list)
    suggested_status: str | None = None

    status: str
    review_notes: str | None
    reviewed_by: str | None
    reviewed_at: datetime | None
    created_at: datetime


class StageAssessmentReviewRequest(BaseModel):
    action: str = Field(pattern="^(confirm|correct|reject)$")
    reviewed_by: str | None = Field(default=None, max_length=120)
    corrected_stage_id: int | None = None
    review_notes: str | None = Field(default=None, max_length=5000)


class MediaRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: MediaKind
    filename: str
    content_type: str
    size_bytes: int
    processing_status: str = "none"
    processing_error: str | None = None
    analysis: dict | None = None
    created_at: datetime


class ReportRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    report_date: date
    author_name: str
    weather: str | None
    notes: str | None
    status: ReportStatus
    content: ReportContent | None
    transcript: str | None
    submitted_by: str | None = None
    submitted_at: datetime | None = None
    review_comment: str | None = None
    approved_by: str | None
    approved_at: datetime | None
    created_at: datetime
    updated_at: datetime

    media: list[MediaRead] = Field(default_factory=list)
    stage_assessments: list[StageAssessmentRead] = Field(default_factory=list)
    project_stages: list[StageSummaryRead] = Field(default_factory=list)
