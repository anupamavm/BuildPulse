"""Authentication and permission checks shared by the API routers."""

from fastapi import Depends, HTTPException, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.project import Project
from app.models.user import ProjectMember, User, UserRole
from app.services import security

SUPER_ADMIN = UserRole.SUPER_ADMIN
ADMIN = UserRole.ADMIN
SUPERVISOR = UserRole.SUPERVISOR
EMPLOYEE = UserRole.EMPLOYEE

# Role groups for each permission.
MANAGERS = {SUPER_ADMIN, ADMIN}
PROJECT_CREATORS = {SUPER_ADMIN, ADMIN, SUPERVISOR}
REPORT_READERS = {SUPER_ADMIN, ADMIN, SUPERVISOR}
REPORT_AUTHORS = {SUPER_ADMIN, ADMIN, SUPERVISOR}
REPORT_APPROVERS = {SUPER_ADMIN, ADMIN}

# Which roles each role may create and edit.
MANAGEABLE_ROLES = {
    SUPER_ADMIN: {ADMIN, SUPERVISOR, EMPLOYEE},
    ADMIN: {SUPERVISOR, EMPLOYEE},
}


def _token_from(request: Request) -> str | None:
    header = request.headers.get("authorization", "")

    if header.lower().startswith("bearer "):
        return header[7:].strip() or None

    return request.cookies.get(settings.auth_cookie_name)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = _token_from(request)
    payload = security.decode_access_token(token) if token else None

    if not payload:
        raise HTTPException(401, "Please sign in.")

    try:
        user = db.get(User, int(payload["sub"]))
    except (KeyError, ValueError):
        user = None

    if not user or not user.is_active or payload.get("ver") != user.token_version:
        raise HTTPException(401, "Your session has ended. Please sign in again.")

    return user


def require_roles(*roles: UserRole):
    allowed = set(roles)

    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed:
            raise HTTPException(403, "You don't have permission to do this.")
        return user

    return dependency


def project_scope(user: User):
    """SQL condition for the projects a user may see, or None for all."""
    if user.role in MANAGERS:
        return None

    member_of = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)

    if user.role == SUPERVISOR:
        return or_(Project.id.in_(member_of), Project.created_by_id == user.id)

    return Project.id.in_(member_of)


def can_access_project(db: Session, user: User, project: Project) -> bool:
    if user.role in MANAGERS:
        return True

    if user.role == SUPERVISOR and project.created_by_id == user.id:
        return True

    return (
        db.get(ProjectMember, {"project_id": project.id, "user_id": user.id})
        is not None
    )


def get_accessible_project(db: Session, user: User, project_id: int) -> Project:
    project = db.get(Project, project_id)

    # 404 rather than 403 so project IDs can't be probed.
    if not project or not can_access_project(db, user, project):
        raise HTTPException(404, "Project not found.")

    return project


def ensure_role(user: User, roles: set[UserRole]) -> None:
    if user.role not in roles:
        raise HTTPException(403, "You don't have permission to do this.")


def ensure_can_edit_project(db: Session, user: User, project: Project) -> None:
    """Managers, or a supervisor on the project, can change its plan."""
    ensure_role(user, PROJECT_CREATORS)

    if not can_access_project(db, user, project):
        raise HTTPException(404, "Project not found.")
