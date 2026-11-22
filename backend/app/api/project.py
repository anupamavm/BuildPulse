
import logging
import uuid
from pathlib import Path

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from starlette.responses import Response

from app.config import settings
from app.database import get_db
from app.models.project import Project, ProjectStatus
from app.models.project_baseline_photo import ProjectBaselinePhoto
from app.models.project_stage import ProjectStage
from app.schemas.project import ProjectCreate, ProjectRead, ProjectUpdate
from app.services import storage

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/projects", tags=["Projects"])

ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}


def get_project_or_404(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    return project


@router.post(
    "",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
):
    project_data = payload.model_dump(exclude={"stages"})

    project = Project(**project_data)

    project.stages = [
        ProjectStage(**stage.model_dump())
        for stage in payload.stages
    ]

    db.add(project)

    try:
        db.commit()
        db.refresh(project)

        # Load relationships for the response.
        project = db.scalar(
            select(Project)
            .options(
                selectinload(Project.stages),
                selectinload(Project.baseline_photos),
            )
            .where(Project.id == project.id)
        )

    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Project code already exists.",
        )

    return project


@router.get("", response_model=list[ProjectRead])
def list_projects(
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    include_archived: bool = False,
    db: Session = Depends(get_db),
):
    query = (
        select(Project)
        .options(
            selectinload(Project.stages),
            selectinload(Project.baseline_photos),
        )
        .order_by(Project.created_at.desc())
    )

    if status_filter:
        query = query.where(Project.status == status_filter)
    elif not include_archived:
        query = query.where(Project.status != ProjectStatus.ARCHIVED)

    return list(db.scalars(query).all())


@router.get("/{project_id}", response_model=ProjectRead)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
):
    project = db.scalar(
        select(Project)
        .options(
            selectinload(Project.stages),
            selectinload(Project.baseline_photos),
        )
        .where(Project.id == project_id)
    )

    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    return project


@router.patch("/{project_id}", response_model=ProjectRead)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    db: Session = Depends(get_db),
):
    project = get_project_or_404(db, project_id)

    changes = payload.model_dump(exclude_unset=True)

    for field, value in changes.items():
        setattr(project, field, value)

    if (
        project.expected_completion_date
        and project.expected_completion_date < project.start_date
    ):
        raise HTTPException(
            status_code=422,
            detail="Completion date cannot be before start date.",
        )

    db.commit()
    db.refresh(project)

    return db.scalar(
        select(Project)
        .options(
            selectinload(Project.stages),
            selectinload(Project.baseline_photos),
        )
        .where(Project.id == project_id)
    )


@router.post("/{project_id}/archive", response_model=ProjectRead)
def archive_project(
    project_id: int,
    db: Session = Depends(get_db),
):
    project = get_project_or_404(db, project_id)

    project.status = ProjectStatus.ARCHIVED

    db.commit()
    db.refresh(project)

    return project


@router.post(
    "/{project_id}/baseline-photos",
    status_code=status.HTTP_201_CREATED,
)
async def upload_baseline_photo(
    project_id: int,
    file: UploadFile = File(...),
    description: str | None = Form(default=None),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)

    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG, PNG and WebP images are supported.",
        )

    data = await file.read()

    max_size = settings.max_upload_mb * 1024 * 1024

    if not data:
        raise HTTPException(
            status_code=400,
            detail="The uploaded image is empty.",
        )

    if len(data) > max_size:
        raise HTTPException(
            status_code=413,
            detail=f"Image exceeds the {settings.max_upload_mb} MB upload limit.",
        )

    extension = Path(file.filename or "").suffix.lower()

    if not extension:
        extension = {
            "image/jpeg": ".jpg",
            "image/png": ".png",
            "image/webp": ".webp",
        }[file.content_type]

    object_key = (
        f"projects/{project_id}/baseline/{uuid.uuid4().hex}{extension}"
    )

    try:
        storage.upload(
            object_key=object_key,
            data=data,
            content_type=file.content_type,
        )

        photo = ProjectBaselinePhoto(
            project_id=project_id,
            object_key=object_key,
            filename=file.filename or f"baseline{extension}",
            content_type=file.content_type,
            size_bytes=len(data),
            description=description,
        )

        db.add(photo)
        db.commit()
        db.refresh(photo)

    except Exception:
        db.rollback()

        try:
            storage.delete(object_key)
        except Exception:
            logger.exception("Failed to clean up baseline photo object.")

        logger.exception("Baseline photo upload failed.")

        raise HTTPException(
            status_code=500,
            detail="Could not save the baseline photo.",
        )

    return {
        "id": photo.id,
        "filename": photo.filename,
        "content_type": photo.content_type,
        "size_bytes": photo.size_bytes,
        "description": photo.description,
        "created_at": photo.created_at,
    }


@router.get("/{project_id}/baseline-photos")
def list_baseline_photos(
    project_id: int,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)

    photos = db.scalars(
        select(ProjectBaselinePhoto)
        .where(ProjectBaselinePhoto.project_id == project_id)
        .order_by(ProjectBaselinePhoto.created_at.desc())
    ).all()

    return [
        {
            "id": photo.id,
            "filename": photo.filename,
            "content_type": photo.content_type,
            "size_bytes": photo.size_bytes,
            "description": photo.description,
            "created_at": photo.created_at,
        }
        for photo in photos
    ]


@router.get("/{project_id}/baseline-photos/{photo_id}/file")
def get_baseline_photo_file(
    project_id: int,
    photo_id: int,
    db: Session = Depends(get_db),
):
    photo = db.scalar(
        select(ProjectBaselinePhoto).where(
            ProjectBaselinePhoto.id == photo_id,
            ProjectBaselinePhoto.project_id == project_id,
        )
    )

    if not photo:
        raise HTTPException(status_code=404, detail="Baseline photo not found.")

    try:
        data = storage.download(photo.object_key)
    except Exception:
        logger.exception("Could not retrieve baseline photo.")
        raise HTTPException(
            status_code=500,
            detail="Could not retrieve the baseline photo.",
        )

    return Response(
        content=data,
        media_type=photo.content_type,
        headers={
            "Content-Disposition": f'inline; filename="{photo.filename}"'
        },
    )


@router.delete(
    "/{project_id}/baseline-photos/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_baseline_photo(
    project_id: int,
    photo_id: int,
    db: Session = Depends(get_db),
):
    photo = db.scalar(
        select(ProjectBaselinePhoto).where(
            ProjectBaselinePhoto.id == photo_id,
            ProjectBaselinePhoto.project_id == project_id,
        )
    )

    if not photo:
        raise HTTPException(status_code=404, detail="Baseline photo not found.")

    try:
        storage.delete(photo.object_key)
    except Exception:
        logger.exception("Could not delete baseline photo from object storage.")
        raise HTTPException(
            status_code=500,
            detail="Could not delete the baseline photo.",
        )

    db.delete(photo)
    db.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)
