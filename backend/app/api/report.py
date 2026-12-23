
import logging
import os
import uuid
from datetime import datetime, timezone

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.api.deps import (
    REPORT_APPROVERS,
    REPORT_AUTHORS,
    REPORT_READERS,
    ensure_role,
    get_accessible_project,
    get_current_user,
)
from app.config import settings
from app.database import get_db
from app.models.user import User
from app.models.project import Project
from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, MediaFile, MediaKind, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.schemas.report import (
    ApproveRequest,
    ReturnRequest,
    SubmitRequest,
    MediaRead,
    ReportCreate,
    ReportRead,
    ReportUpdate,
    StageAssessmentReviewRequest,
)
from app.services import ai, pdf, storage, video

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1",
    tags=["Daily reports"],
    dependencies=[Depends(get_current_user)],
)

PHOTO_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
}


def _get_project(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(404, "Project not found.")

    return project

def _authorize_project(db: Session, user: User, project_id: int, roles) -> None:
    ensure_role(user, roles)
    get_accessible_project(db, user, project_id)


def _authorize_report(db: Session, user: User, report_id: int, roles) -> None:
    ensure_role(user, roles)
    report = db.get(DailyReport, report_id)

    if not report:
        raise HTTPException(404, "Report not found.")

    get_accessible_project(db, user, report.project_id)


def _get_report(db: Session, report_id: int) -> DailyReport:
    report = db.scalar(
        select(DailyReport)
        .where(DailyReport.id == report_id)
        .options(
            selectinload(DailyReport.media),
            selectinload(DailyReport.stage_assessments).selectinload(
                ReportStageAssessment.predicted_stage
            ),
            selectinload(DailyReport.stage_assessments).selectinload(
                ReportStageAssessment.confirmed_stage
            ),
        )
    )

    if not report:
        raise HTTPException(404, "Report not found.")

    _attach_project_stages(db, [report])
    return report


def _attach_project_stages(
    db: Session,
    reports: list[DailyReport],
) -> list[DailyReport]:
    if not reports:
        return reports

    project_ids = {report.project_id for report in reports}

    stages = list(
        db.scalars(
            select(ProjectStage)
            .where(ProjectStage.project_id.in_(project_ids))
            .order_by(
                ProjectStage.project_id,
                ProjectStage.sequence,
            )
        ).all()
    )

    stages_by_project: dict[int, list[ProjectStage]] = {}

    for stage in stages:
        stages_by_project.setdefault(stage.project_id, []).append(stage)

    for report in reports:
        # Transient response attribute; no database column or
        # relationship needs to be added to DailyReport.
        report.project_stages = stages_by_project.get(
            report.project_id,
            [],
        )

    return reports


def _ensure_editable(report: DailyReport) -> None:
    """Site supervisor changes are allowed only before submission."""
    if report.status == ReportStatus.APPROVED:
        raise HTTPException(409, "Approved reports are locked.")

    if report.status == ReportStatus.SUBMITTED:
        raise HTTPException(
            409,
            "This report is waiting for admin approval. Ask the admin to "
            "return it if it needs changes.",
        )


def _ensure_submitted(report: DailyReport) -> None:
    """Admin review actions are allowed only on submitted reports."""
    if report.status != ReportStatus.SUBMITTED:
        raise HTTPException(
            409,
            "The site supervisor must submit this report before it can be "
            "reviewed.",
        )


def _classify(content_type: str) -> MediaKind:
    if content_type in PHOTO_TYPES:
        return MediaKind.PHOTO

    if content_type.startswith("video/"):
        return MediaKind.VIDEO

    if content_type.startswith("audio/"):
        return MediaKind.AUDIO

    raise HTTPException(
        415,
        "Unsupported file type. Use JPEG/PNG/WebP/GIF photos, video or audio.",
    )


@router.post(
    "/projects/{project_id}/reports",
    response_model=ReportRead,
    status_code=status.HTTP_201_CREATED,
)
def create_report(
    project_id: int,
    payload: ReportCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_project(db, user, project_id, REPORT_AUTHORS)
    _get_project(db, project_id)

    data = payload.model_dump()
    data["author_name"] = (data.get("author_name") or "").strip() or user.full_name

    report = DailyReport(
        project_id=project_id,
        **data,
    )

    db.add(report)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            409,
            "A report for this project and date already exists.",
        )

    return _get_report(db, report.id)


@router.get(
    "/projects/{project_id}/reports",
    response_model=list[ReportRead],
)
def list_reports(
    project_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_project(db, user, project_id, REPORT_READERS)
    _get_project(db, project_id)

    query = (
        select(DailyReport)
        .where(DailyReport.project_id == project_id)
        .options(
            selectinload(DailyReport.media),
            selectinload(DailyReport.stage_assessments).selectinload(
                ReportStageAssessment.predicted_stage
            ),
            selectinload(DailyReport.stage_assessments).selectinload(
                ReportStageAssessment.confirmed_stage
            ),
        )
        .order_by(DailyReport.report_date.desc())
    )

    reports = list(db.scalars(query).all())
    return _attach_project_stages(db, reports)


@router.get("/reports/{report_id}", response_model=ReportRead)
def get_report(
    report_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_READERS)
    return _get_report(db, report_id)


@router.patch("/reports/{report_id}", response_model=ReportRead)
def update_report(
    report_id: int,
    payload: ReportUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    changes = payload.model_dump(exclude_unset=True)

    if "content" in changes:
        if changes["content"] is None:
            raise HTTPException(422, "Content cannot be null.")

        # Keep "returned" so the admin comment stays visible until resubmission.
        if report.status != ReportStatus.RETURNED:
            report.status = ReportStatus.GENERATED

    for field, value in changes.items():
        setattr(report, field, value)

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/media",
    response_model=MediaRead,
    status_code=status.HTTP_201_CREATED,
)
def upload_media(
    report_id: int,
    background: BackgroundTasks,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    content_type = (file.content_type or "").lower()
    kind = _classify(content_type)

    limit = settings.max_upload_mb * 1024 * 1024
    data = file.file.read(limit + 1)

    if not data:
        raise HTTPException(422, "File is empty.")

    if len(data) > limit:
        raise HTTPException(
            413,
            f"File exceeds {settings.max_upload_mb} MB limit.",
        )

    filename = os.path.basename(file.filename or "upload")[:240]
    extension = os.path.splitext(filename)[1][:10]
    object_key = f"reports/{report_id}/{uuid.uuid4().hex}{extension}"

    try:
        storage.upload(object_key, data, content_type)
    except (BotoCoreError, ClientError):
        logger.exception("Media upload failed")
        raise HTTPException(502, "Could not store the file.")

    media = MediaFile(
        report_id=report_id,
        kind=kind,
        object_key=object_key,
        filename=filename,
        content_type=content_type,
        size_bytes=len(data),
        processing_status="pending" if kind == MediaKind.VIDEO else "none",
    )

    db.add(media)
    db.commit()
    db.refresh(media)

    if kind == MediaKind.VIDEO:
        background.add_task(video.process_video, media.id)

    return media


@router.post(
    "/reports/{report_id}/media/{media_id}/process",
    response_model=MediaRead,
    status_code=status.HTTP_202_ACCEPTED,
)
def reprocess_video(
    report_id: int,
    media_id: int,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    media = db.get(MediaFile, media_id)

    if not media or media.report_id != report_id:
        raise HTTPException(404, "Media not found.")

    if media.kind != MediaKind.VIDEO:
        raise HTTPException(422, "Only videos can be processed.")

    if media.processing_status in ("pending", "processing"):
        raise HTTPException(409, "This video is already being processed.")

    media.processing_status = "pending"
    media.processing_error = None

    db.commit()
    db.refresh(media)

    background.add_task(video.process_video, media.id)

    return media


@router.get("/reports/{report_id}/media/{media_id}/file")
def download_media(
    report_id: int,
    media_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_READERS)
    media = db.get(MediaFile, media_id)

    if not media or media.report_id != report_id:
        raise HTTPException(404, "Media not found.")

    try:
        data = storage.download(media.object_key)
    except (BotoCoreError, ClientError):
        raise HTTPException(502, "Could not read the file.")

    return Response(
        content=data,
        media_type=media.content_type,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.delete(
    "/reports/{report_id}/media/{media_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_media(
    report_id: int,
    media_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    media = db.get(MediaFile, media_id)

    if not media or media.report_id != report_id:
        raise HTTPException(404, "Media not found.")

    object_key = media.object_key

    db.delete(media)
    db.commit()

    try:
        storage.delete(object_key)
    except (BotoCoreError, ClientError):
        logger.warning("Could not delete object %s", object_key)



@router.post(
    "/reports/{report_id}/generate",
    response_model=ReportRead,
)
def generate_report(
    report_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    # Wait until all videos have finished processing.
    if any(
        media.kind == MediaKind.VIDEO
        and media.processing_status in ("pending", "processing")
        for media in report.media
    ):
        raise HTTPException(
            409,
            "Videos are still being analysed. Try again shortly.",
        )

    has_input = bool(report.notes and report.notes.strip()) or any(
        media.kind in (MediaKind.PHOTO, MediaKind.AUDIO)
        or (
            media.kind == MediaKind.VIDEO
            and media.processing_status == "done"
        )
        for media in report.media
    )

    if not has_input:
        raise HTTPException(
            422,
            "Add notes, photos, audio or an analysed video before generating.",
        )

    project = _get_project(db, report.project_id)

    # ---------------------------------------------------------
    # STEP 1: Generate the structured daily report.
    # ---------------------------------------------------------
    try:
        content, transcript = ai.generate_content(
            report,
            project.name,
        )

    except ai.AIConfigError as exc:
        raise HTTPException(503, str(exc))

    except ai.UnsupportedMediaError as exc:
        raise HTTPException(422, str(exc))

    except Exception as exc:
        logger.exception("AI report generation failed")

        status_code = getattr(exc, "status_code", None)

        if status_code in (429, 500, 502, 503, 504):
            detail = (
                "The AI service is busy right now. "
                "Please try again in a minute."
            )
        elif status_code in (400, 401, 403):
            detail = (
                "The AI service rejected the request. "
                "Check the API key and model settings."
            )
        else:
            detail = "AI report generation failed. Please try again."

        raise HTTPException(502, detail)

    report.content = content.model_dump()
    report.transcript = transcript or None
    report.status = ReportStatus.GENERATED

    db.flush()

    # ---------------------------------------------------------
    # STEP 2: Load previous reports for project comparison.
    # ---------------------------------------------------------
    previous_reports = list(
        db.scalars(
            select(DailyReport)
            .where(
                DailyReport.project_id == project.id,
                DailyReport.report_date < report.report_date,
            )
            .options(selectinload(DailyReport.media))
            .order_by(DailyReport.report_date.desc())
            .limit(5)
        ).all()
    )

    # ---------------------------------------------------------
    # STEP 3: Identify project-specific construction stages.
    # ---------------------------------------------------------
    try:
        predictions = ai.identify_project_stages(
            report=report,
            project=project,
            previous_reports=previous_reports,
            transcript=transcript or "",
        )

        # Remove old pending predictions so that a regeneration
        # replaces unreviewed AI results, not PM decisions.
        for existing in list(report.stage_assessments):
            if existing.status == "pending":
                db.delete(existing)

        db.flush()

        for prediction in predictions:
            # Never overwrite a stage assessment already reviewed
            # by the project manager.
            reviewed_assessment = db.scalar(
                select(ReportStageAssessment).where(
                    ReportStageAssessment.report_id == report.id,
                    ReportStageAssessment.predicted_stage_id
                    == prediction["predicted_stage_id"],
                    ReportStageAssessment.status.in_(
                        ["confirmed", "corrected", "rejected"]
                    ),
                )
            )

            if reviewed_assessment:
                continue

            assessment = ReportStageAssessment(
                report_id=report.id,
                predicted_stage_id=prediction["predicted_stage_id"],
                confidence_score=prediction["confidence_score"],
                observations=prediction["observations"],
                progress_observations=prediction[
                    "progress_observations"
                ],
                evidence_media_ids=prediction["evidence_media_ids"],
                criteria_met=prediction.get("criteria_met", []),
                activities_seen=prediction.get("activities_seen", []),
                suggested_status=prediction.get("suggested_status"),
                status="pending",
            )

            db.add(assessment)

    except Exception:
        # A stage-analysis failure must not destroy a successfully
        # generated daily report.
        logger.exception(
            "Stage identification failed for report %s",
            report.id,
        )

    # ---------------------------------------------------------
    # STEP 4: Save report and AI assessments.
    # ---------------------------------------------------------
    db.commit()

    return _get_report(db, report_id)


def _apply_confirmed_progress(
    stage: ProjectStage,
    criteria_met: list[str],
    suggested_status: str | None,
) -> None:
    """Record PM-confirmed evidence on the project's stage plan."""
    criteria = stage.completion_criteria or []
    met = set(stage.criteria_met or []) | (set(criteria_met) & set(criteria))

    # New list so SQLAlchemy detects the JSON change.
    stage.criteria_met = [criterion for criterion in criteria if criterion in met]

    if stage.status == "completed":
        return

    all_met = bool(criteria) and len(stage.criteria_met) == len(criteria)

    if all_met or (not criteria and suggested_status == "completed"):
        stage.status = "completed"
    else:
        stage.status = "in_progress"


@router.post(
    "/reports/{report_id}/stage-assessments/{assessment_id}/review",
    response_model=ReportRead,
)
def review_stage_assessment(
    report_id: int,
    assessment_id: int,
    payload: StageAssessmentReviewRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_APPROVERS)
    report = _get_report(db, report_id)
    _ensure_submitted(report)

    assessment = db.scalar(
        select(ReportStageAssessment).where(
            ReportStageAssessment.id == assessment_id,
            ReportStageAssessment.report_id == report_id,
        )
    )

    if not assessment:
        raise HTTPException(404, "Stage assessment not found.")

    if assessment.status != "pending":
        raise HTTPException(
            409,
            "This stage assessment has already been reviewed.",
        )

    # Ensure the AI prediction itself belongs to this report's project.
    predicted_stage = db.scalar(
        select(ProjectStage).where(
            ProjectStage.id == assessment.predicted_stage_id,
            ProjectStage.project_id == report.project_id,
        )
    )

    if not predicted_stage:
        raise HTTPException(
            409,
            "The predicted stage is not part of this project's stage plan.",
        )

    if payload.action == "confirm":
        if payload.corrected_stage_id is not None:
            raise HTTPException(
                422,
                "Do not provide a corrected stage when confirming.",
            )

        assessment.confirmed_stage_id = predicted_stage.id
        assessment.status = "confirmed"
        _apply_confirmed_progress(
            predicted_stage,
            assessment.criteria_met or [],
            assessment.suggested_status,
        )

    elif payload.action == "correct":
        if payload.corrected_stage_id is None:
            raise HTTPException(
                422,
                "A corrected stage ID is required.",
            )

        corrected_stage = db.scalar(
            select(ProjectStage).where(
                ProjectStage.id == payload.corrected_stage_id,
                ProjectStage.project_id == report.project_id,
            )
        )

        if not corrected_stage:
            raise HTTPException(
                422,
                "The corrected stage does not belong to this project.",
            )

        assessment.confirmed_stage_id = corrected_stage.id
        assessment.status = "corrected"
        # The AI's criteria belong to the predicted stage, so only record
        # that work is under way on the corrected stage.
        _apply_confirmed_progress(corrected_stage, [], None)

    elif payload.action == "reject":
        if payload.corrected_stage_id is not None:
            raise HTTPException(
                422,
                "Do not provide a corrected stage when rejecting.",
            )

        assessment.confirmed_stage_id = None
        assessment.status = "rejected"

    assessment.reviewed_by = user.full_name
    assessment.reviewed_at = datetime.now(timezone.utc)
    assessment.review_notes = (
        payload.review_notes.strip()
        if payload.review_notes and payload.review_notes.strip()
        else None
    )

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/approve",
    response_model=ReportRead,
)
def approve_report(
    report_id: int,
    payload: ApproveRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_APPROVERS)
    report = _get_report(db, report_id)
    _ensure_submitted(report)

    pending = [
        assessment
        for assessment in report.stage_assessments
        if assessment.status == "pending"
    ]

    if pending:
        raise HTTPException(
            422,
            f"Review the {len(pending)} pending stage suggestion(s) before "
            "approving.",
        )

    report.status = ReportStatus.APPROVED
    report.approved_by = user.full_name
    report.approved_at = datetime.now(timezone.utc)

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/submit",
    response_model=ReportRead,
)
def submit_report(
    report_id: int,
    payload: SubmitRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_AUTHORS)
    report = _get_report(db, report_id)
    _ensure_editable(report)

    if not report.content:
        raise HTTPException(
            422,
            "Generate or write the report content before submitting.",
        )

    if any(
        media.kind == MediaKind.VIDEO
        and media.processing_status in ("pending", "processing")
        for media in report.media
    ):
        raise HTTPException(
            409,
            "Videos are still being analysed. Submit once they finish.",
        )

    report.status = ReportStatus.SUBMITTED
    report.submitted_by = user.full_name
    report.submitted_at = datetime.now(timezone.utc)

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/return",
    response_model=ReportRead,
)
def return_report(
    report_id: int,
    payload: ReturnRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_APPROVERS)
    report = _get_report(db, report_id)
    _ensure_submitted(report)

    report.status = ReportStatus.RETURNED
    report.review_comment = (
        f"{payload.comment.strip()} (returned by {user.full_name})"
    )

    db.commit()

    return _get_report(db, report_id)


@router.get("/reports/{report_id}/pdf")
def download_pdf(
    report_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _authorize_report(db, user, report_id, REPORT_READERS)
    report = _get_report(db, report_id)

    if not report.content:
        raise HTTPException(422, "Report has no content yet.")

    project = _get_project(db, report.project_id)
    data = pdf.build_pdf(report, project)

    return Response(
        content=data,
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="{project.code}-{report.report_date}.pdf"'
            )
        },
    )
