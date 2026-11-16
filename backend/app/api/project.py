
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.project import Project, ProjectStatus
from app.schemas.project import (
    ProjectCreate,
    ProjectRead,
    ProjectUpdate,
)

router = APIRouter(
    prefix="/api/v1/projects",
    tags=["Projects"],
)


@router.post(
    "",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
):
    project = Project(**payload.model_dump())

    db.add(project)

    try:
        db.commit()
        db.refresh(project)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Project code already exists.",
        )

    return project


@router.get("", response_model=list[ProjectRead])
def list_projects(
    status_filter: ProjectStatus | None = Query(
        default=None,
        alias="status",
    ),
    include_archived: bool = False,
    db: Session = Depends(get_db),
):
    query = select(Project).order_by(
        Project.created_at.desc()
    )

    if status_filter:
        query = query.where(
            Project.status == status_filter
        )
    elif not include_archived:
        query = query.where(
            Project.status != ProjectStatus.ARCHIVED
        )

    return list(db.scalars(query).all())


@router.get("/{project_id}", response_model=ProjectRead)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(
            status_code=404,
            detail="Project not found.",
        )

    return project


@router.patch("/{project_id}", response_model=ProjectRead)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(
            status_code=404,
            detail="Project not found.",
        )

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

    return project


@router.post(
    "/{project_id}/archive",
    response_model=ProjectRead,
)
def archive_project(
    project_id: int,
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)

    if not project:
        raise HTTPException(
            status_code=404,
            detail="Project not found.",
        )

    project.status = ProjectStatus.ARCHIVED

    db.commit()
    db.refresh(project)

    return project
