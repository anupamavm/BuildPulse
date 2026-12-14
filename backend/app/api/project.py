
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
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from starlette.responses import Response

from app.api.deps import (
    MANAGERS,
    PROJECT_CREATORS,
    SUPER_ADMIN,
    SUPERVISOR,
    can_access_project,
    ensure_can_edit_project,
    get_accessible_project,
    get_current_user,
    project_scope,
    require_roles,
)
from app.config import settings
from app.database import get_db
from app.models.user import Client, ProjectMember, User, UserRole
from app.schemas.account import UserBrief
from app.models.project import Project, ProjectStatus
from app.models.project_baseline_photo import ProjectBaselinePhoto
from app.models.procurement import Material, MaterialOrder
from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, MediaFile, ReportStatus
from app.schemas.project import (
    ProjectCreate,
    ProjectRead,
    ProjectStageUpdate,
    ProjectUpdate,
    stage_progress_percent,
)
from app.services import storage

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/projects",
    tags=["Projects"],
    dependencies=[Depends(get_current_user)],
)

ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}


def _load_project(db: Session, project_id: int) -> Project:
    return db.scalar(
        select(Project)
        .options(
            selectinload(Project.stages),
            selectinload(Project.baseline_photos),
        )
        .where(Project.id == project_id)
    )


def _resolve_client(db: Session, client_id: int | None) -> Client | None:
    if client_id is None:
        return None

    client = db.get(Client, client_id)

    if not client or not client.is_active:
        raise HTTPException(status_code=422, detail="Client not found.")

    return client


def _assignable_members(db: Session, user_ids: list[int]) -> list[User]:
    """Active supervisors and employees; admins already see every project."""
    if not user_ids:
        return []

    users = list(
        db.scalars(select(User).where(User.id.in_(set(user_ids)))).all()
    )

    if len(users) != len(set(user_ids)) or any(
        not member.is_active
        or member.role not in (UserRole.SUPERVISOR, UserRole.EMPLOYEE)
        for member in users
    ):
        raise HTTPException(
            status_code=422,
            detail="Only active supervisors and employees can be assigned.",
        )

    return users


SUPERVISOR_REQUIRED = "Assign at least one site supervisor to the project."


def _require_supervisor(members: list[User]) -> None:
    if not any(member.role == UserRole.SUPERVISOR for member in members):
        raise HTTPException(status_code=422, detail=SUPERVISOR_REQUIRED)


def _check_materials(db: Session, material_ids: set[int]) -> None:
    if not material_ids:
        return

    found = set(
        db.scalars(
            select(Material.id).where(
                Material.id.in_(material_ids), Material.is_active.is_(True)
            )
        ).all()
    )

    if found != material_ids:
        raise HTTPException(
            status_code=422,
            detail="A material in the plan no longer exists. Remove it and try again.",
        )


@router.post(
    "",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
)
def create_project(
    payload: ProjectCreate,
    user: User = Depends(require_roles(*PROJECT_CREATORS)),
    db: Session = Depends(get_db),
):
    project_data = payload.model_dump(exclude={"stages", "member_ids", "materials"})

    client = _resolve_client(db, payload.client_id)
    project_data["client_name"] = (
        client.name if client else (payload.client_name or "").strip()
    )

    project = Project(**project_data, created_by_id=user.id)

    project.stages = [
        ProjectStage(**stage.model_dump())
        for stage in payload.stages
    ]

    member_ids = set(payload.member_ids)
    if user.role == SUPERVISOR:
        # The creating supervisor works on the project.
        member_ids.add(user.id)

    members = _assignable_members(db, list(member_ids))
    _require_supervisor(members)
    _check_materials(db, {item.material_id for item in payload.materials})

    db.add(project)

    try:
        db.flush()
        db.add_all(
            ProjectMember(project_id=project.id, user_id=member.id)
            for member in members
        )

        stage_ids = {stage.sequence: stage.id for stage in project.stages}
        db.add_all(
            MaterialOrder(
                project_id=project.id,
                stage_id=stage_ids.get(item.stage_sequence),
                material_id=item.material_id,
                quantity=item.quantity,
                notes=(item.notes or "").strip() or None,
                status="planned",
                created_by_id=user.id,
            )
            for item in payload.materials
        )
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
    user: User = Depends(get_current_user),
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

    scope = project_scope(user)
    if scope is not None:
        query = query.where(scope)

    if status_filter:
        query = query.where(Project.status == status_filter)
    elif not include_archived:
        query = query.where(Project.status != ProjectStatus.ARCHIVED)

    return list(db.scalars(query).all())


@router.get("/{project_id}", response_model=ProjectRead)
def get_project(
    project_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_accessible_project(db, user, project_id)
    return _load_project(db, project_id)


@router.patch("/{project_id}", response_model=ProjectRead)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_accessible_project(db, user, project_id)
    ensure_can_edit_project(db, user, project)

    changes = payload.model_dump(exclude_unset=True)

    if changes.get("status") == ProjectStatus.ARCHIVED and user.role not in MANAGERS:
        raise HTTPException(status_code=403, detail="Only admins can archive projects.")

    if "client_id" in changes:
        client = _resolve_client(db, changes["client_id"])
        if client:
            changes["client_name"] = client.name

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


@router.patch(
    "/{project_id}/stages/{stage_id}",
    response_model=ProjectRead,
)
def update_stage_progress(
    project_id: int,
    stage_id: int,
    payload: ProjectStageUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ensure_can_edit_project(
        db, user, get_accessible_project(db, user, project_id)
    )

    stage = db.scalar(
        select(ProjectStage).where(
            ProjectStage.id == stage_id,
            ProjectStage.project_id == project_id,
        )
    )

    if not stage:
        raise HTTPException(status_code=404, detail="Stage not found.")

    if payload.criteria_met is not None:
        unknown = set(payload.criteria_met) - set(stage.completion_criteria or [])

        if unknown:
            raise HTTPException(
                status_code=422,
                detail="Only this stage's completion criteria can be marked met.",
            )

        # Keep the stage's own criteria order.
        stage.criteria_met = [
            criterion
            for criterion in stage.completion_criteria
            if criterion in payload.criteria_met
        ]

        if stage.status == "planned" and stage.criteria_met:
            stage.status = "in_progress"

    if payload.status is not None:
        stage.status = payload.status

    db.commit()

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
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    project.status = ProjectStatus.ARCHIVED

    db.commit()
    db.refresh(project)

    return project


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: int,
    confirm: str = Query(description="The project code, to confirm."),
    _: User = Depends(require_roles(SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    """Permanently delete a project with its reports, media and orders."""
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    if confirm.strip() != project.code:
        raise HTTPException(
            status_code=422, detail="Type the project code to confirm."
        )

    report_ids = select(DailyReport.id).where(DailyReport.project_id == project_id)
    object_keys = list(
        db.scalars(
            select(MediaFile.object_key).where(MediaFile.report_id.in_(report_ids))
        ).all()
    ) + [photo.object_key for photo in project.baseline_photos]

    # Reports first: their stage assessments block deleting the stages.
    # Media and assessments go with them (ON DELETE CASCADE).
    db.execute(delete(DailyReport).where(DailyReport.project_id == project_id))
    db.delete(project)
    db.commit()

    for key in object_keys:
        try:
            storage.delete(key)
        except Exception:
            # The records are gone; a leftover file is only wasted space.
            logger.warning("Could not delete %s from object storage.", key)

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{project_id}/baseline-photos",
    status_code=status.HTTP_201_CREATED,
)
async def upload_baseline_photo(
    project_id: int,
    file: UploadFile = File(...),
    description: str | None = Form(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ensure_can_edit_project(
        db, user, get_accessible_project(db, user, project_id)
    )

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
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_accessible_project(db, user, project_id)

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
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_accessible_project(db, user, project_id)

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
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ensure_can_edit_project(
        db, user, get_accessible_project(db, user, project_id)
    )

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


# --- Team ----------------------------------------------------------------------


class MembersUpdate(BaseModel):
    user_ids: list[int] = Field(default_factory=list, max_length=200)


@router.get("/{project_id}/members", response_model=list[UserBrief])
def list_members(
    project_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_accessible_project(db, user, project_id)

    return list(
        db.scalars(
            select(User)
            .join(ProjectMember, ProjectMember.user_id == User.id)
            .where(ProjectMember.project_id == project_id, User.is_active.is_(True))
            .order_by(User.role, User.full_name)
        ).all()
    )


@router.put("/{project_id}/members", response_model=list[UserBrief])
def set_members(
    project_id: int,
    payload: MembersUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_accessible_project(db, user, project_id)
    ensure_can_edit_project(db, user, project)

    wanted = set(payload.user_ids)

    if user.role == SUPERVISOR and project.created_by_id != user.id:
        # Keep supervisors from removing themselves from a shared project.
        wanted.add(user.id)

    members = _assignable_members(db, list(wanted))
    _require_supervisor(members)

    current = {
        member.user_id: member
        for member in db.scalars(
            select(ProjectMember).where(ProjectMember.project_id == project_id)
        ).all()
    }

    for user_id, member in current.items():
        if user_id not in wanted:
            db.delete(member)

    for member in members:
        if member.id not in current:
            db.add(ProjectMember(project_id=project_id, user_id=member.id))

    db.commit()

    return list_members(project_id, user, db)


# --- Status and next steps -----------------------------------------------------


@router.get("/{project_id}/overview")
def project_overview(
    project_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Where the project stands and what comes next, for the whole team.

    Employees can't open daily reports, so the next steps from the latest
    approved report are included here.
    """
    get_accessible_project(db, user, project_id)
    project = _load_project(db, project_id)

    def stage_info(stage: ProjectStage) -> dict:
        met = set(stage.criteria_met or [])
        return {
            "id": stage.id,
            "name": stage.name,
            "status": stage.status,
            "description": stage.description,
            "planned_start_date": stage.planned_start_date,
            "planned_end_date": stage.planned_end_date,
            "activities": stage.activities or [],
            "remaining_criteria": [
                criterion
                for criterion in stage.completion_criteria or []
                if criterion not in met
            ],
            "progress_percent": stage_progress_percent(
                stage.status, stage.completion_criteria or [], stage.criteria_met
            ),
        }

    stages = list(project.stages)
    current = [stage for stage in stages if stage.status == "in_progress"]
    upcoming = [stage for stage in stages if stage.status == "planned"]

    latest = db.scalar(
        select(DailyReport)
        .where(
            DailyReport.project_id == project_id,
            DailyReport.status == ReportStatus.APPROVED,
        )
        .order_by(DailyReport.report_date.desc())
        .limit(1)
    )

    latest_next_steps = None
    if latest and latest.content:
        latest_next_steps = {
            "report_date": latest.report_date,
            "items": list(latest.content.get("next_steps") or []),
        }

    return {
        "project_id": project.id,
        "progress_percent": ProjectRead.model_validate(project).progress_percent,
        "stages_completed": sum(1 for stage in stages if stage.status == "completed"),
        "stages_total": len(stages),
        "current_stages": [stage_info(stage) for stage in current],
        "next_stages": [stage_info(stage) for stage in upcoming[:2]],
        "latest_next_steps": latest_next_steps,
    }
