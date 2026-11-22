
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

from app.config import settings
from app.database import get_db
from app.models.project import Project
from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, MediaFile, MediaKind, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.schemas.report import (
    ApproveRequest,
    MediaRead,
    ReportCreate,
    ReportRead,
    ReportUpdate,
    StageAssessmentReviewRequest,
)
from app.services import ai, pdf, storage, video

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1", tags=["Daily reports"])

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

    return report


def _ensure_editable(report: DailyReport) -> None:
    if report.status == ReportStatus.APPROVED:
        raise HTTPException(409, "Approved reports are locked.")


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
    db: Session = Depends(get_db),
):
    _get_project(db, project_id)

    report = DailyReport(
        project_id=project_id,
        **payload.model_dump(),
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
    db: Session = Depends(get_db),
):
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

    return list(db.scalars(query).all())


@router.get("/reports/{report_id}", response_model=ReportRead)
def get_report(
    report_id: int,
    db: Session = Depends(get_db),
):
    return _get_report(db, report_id)


@router.patch("/reports/{report_id}", response_model=ReportRead)
def update_report(
    report_id: int,
    payload: ReportUpdate,
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    _ensure_editable(report)

    changes = payload.model_dump(exclude_unset=True)

    if "content" in changes:
        if changes["content"] is None:
            raise HTTPException(422, "Content cannot be null.")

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
    db: Session = Depends(get_db),
):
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
    db: Session = Depends(get_db),
):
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
    db: Session = Depends(get_db),
):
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
    db: Session = Depends(get_db),
):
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
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    _ensure_editable(report)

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

    try:
        content, transcript = ai.generate_content(report, project.name)
    except ai.AIConfigError as exc:
        raise HTTPException(503, str(exc))
    except ai.UnsupportedMediaError as exc:
        raise HTTPException(422, str(exc))
    except Exception as exc:
        logger.exception("AI generation failed")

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
            detail = "AI generation failed. Please try again."

        raise HTTPException(502, detail)

    report.content = content.model_dump()
    report.transcript = transcript or None
    report.status = ReportStatus.GENERATED

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/stage-assessments/{assessment_id}/review",
    response_model=ReportRead,
)
def review_stage_assessment(
    report_id: int,
    assessment_id: int,
    payload: StageAssessmentReviewRequest,
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    _ensure_editable(report)

    assessment = db.get(ReportStageAssessment, assessment_id)

    if not assessment or assessment.report_id != report_id:
        raise HTTPException(404, "Stage assessment not found.")

    if assessment.status != "pending":
        raise HTTPException(
            409,
            "This stage assessment has already been reviewed.",
        )

    if payload.action == "confirm":
        if payload.corrected_stage_id is not None:
            raise HTTPException(
                422,
                "Do not provide a corrected stage when confirming.",
            )

        assessment.confirmed_stage_id = assessment.predicted_stage_id
        assessment.status = "confirmed"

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

    elif payload.action == "reject":
        if payload.corrected_stage_id is not None:
            raise HTTPException(
                422,
                "Do not provide a corrected stage when rejecting.",
            )

        assessment.confirmed_stage_id = None
        assessment.status = "rejected"

    assessment.reviewed_by = payload.reviewed_by
    assessment.reviewed_at = datetime.now(timezone.utc)
    assessment.review_notes = payload.review_notes

    db.commit()

    return _get_report(db, report_id)


@router.post(
    "/reports/{report_id}/approve",
    response_model=ReportRead,
)
def approve_report(
    report_id: int,
    payload: ApproveRequest,
    db: Session = Depends(get_db),
):
    report = _get_report(db, report_id)
    _ensure_editable(report)

    if not report.content:
        raise HTTPException(
            422,
            "Generate or write the report content first.",
        )

    report.status = ReportStatus.APPROVED
    report.approved_by = payload.approved_by
    report.approved_at = datetime.now(timezone.utc)

    db.commit()

    return _get_report(db, report_id)


@router.get("/reports/{report_id}/pdf")
def download_pdf(
    report_id: int,
    db: Session = Depends(get_db),
):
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
