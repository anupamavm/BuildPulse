from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import (
    MANAGEABLE_ROLES,
    MANAGERS,
    PROJECT_CREATORS,
    SUPERVISOR,
    get_current_user,
    require_roles,
)
from app.database import get_db
from app.models.user import Client, User, UserRole
from app.schemas.account import (
    ClientCreate,
    ClientRead,
    ClientUpdate,
    PasswordReset,
    UserBrief,
    UserCreate,
    UserRead,
    UserUpdate,
)
from app.services.security import hash_password

router = APIRouter(
    prefix="/api/v1",
    tags=["Users and clients"],
    dependencies=[Depends(get_current_user)],
)


def _ensure_can_manage(actor: User, role: UserRole) -> None:
    if role not in MANAGEABLE_ROLES.get(actor.role, set()):
        if role == UserRole.SUPER_ADMIN:
            raise HTTPException(
                403, "The super admin account is managed in .env, not in the app."
            )
        raise HTTPException(403, f"You can't manage {role.value.replace('_', ' ')} accounts.")


def _email_taken(db: Session, email: str, exclude_id: int | None = None) -> bool:
    query = select(User.id).where(func.lower(User.email) == email.lower())
    if exclude_id is not None:
        query = query.where(User.id != exclude_id)
    return db.scalar(query) is not None


# --- Users -------------------------------------------------------------------


@router.get("/users", response_model=list[UserRead])
def list_users(
    role: UserRole | None = None,
    include_inactive: bool = False,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    query = select(User).order_by(User.role, User.full_name)

    if user.role != UserRole.SUPER_ADMIN:
        query = query.where(User.role != UserRole.SUPER_ADMIN)
    if role:
        query = query.where(User.role == role)
    if not include_inactive:
        query = query.where(User.is_active.is_(True))

    return list(db.scalars(query).all())


@router.get("/users/directory", response_model=list[UserBrief])
def user_directory(
    roles: list[UserRole] = Query(default=[UserRole.SUPERVISOR, UserRole.EMPLOYEE]),
    user: User = Depends(require_roles(*PROJECT_CREATORS)),
    db: Session = Depends(get_db),
):
    """Active supervisors and employees, for assigning people to projects."""
    allowed = {UserRole.SUPERVISOR, UserRole.EMPLOYEE}
    if user.role in MANAGERS:
        allowed.add(UserRole.ADMIN)

    wanted = [role for role in roles if role in allowed]

    return list(
        db.scalars(
            select(User)
            .where(User.is_active.is_(True), User.role.in_(wanted))
            .order_by(User.full_name)
        ).all()
    )


@router.post("/users", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    actor: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    _ensure_can_manage(actor, payload.role)

    email = payload.email.lower()
    if _email_taken(db, email):
        raise HTTPException(409, "A user with this email already exists.")

    user = User(
        email=email,
        full_name=payload.full_name.strip(),
        phone=(payload.phone or "").strip() or None,
        job_title=(payload.job_title or "").strip() or None,
        role=payload.role,
        password_hash=hash_password(payload.password),
        # They set their own password on first sign-in.
        must_change_password=True,
        created_by_id=actor.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.patch("/users/{user_id}", response_model=UserRead)
def update_user(
    user_id: int,
    payload: UserUpdate,
    actor: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    user = db.get(User, user_id)
    if not user or (user.role == UserRole.SUPER_ADMIN and actor.role != UserRole.SUPER_ADMIN):
        raise HTTPException(404, "User not found.")

    if user.id == actor.id:
        raise HTTPException(409, "You can't change your own account here.")

    _ensure_can_manage(actor, user.role)
    changes = payload.model_dump(exclude_unset=True)

    if "role" in changes and changes["role"] is not None:
        _ensure_can_manage(actor, changes["role"])

    if changes.get("email"):
        changes["email"] = changes["email"].lower()
        if _email_taken(db, changes["email"], exclude_id=user.id):
            raise HTTPException(409, "A user with this email already exists.")

    for field, value in changes.items():
        if value is None and field in ("email", "full_name", "role", "is_active", "receive_digest"):
            continue
        if isinstance(value, str):
            value = value.strip() or None
        setattr(user, field, value)

    if changes.get("is_active") is False or "role" in changes:
        # Sign the person out so the change applies at once.
        user.token_version += 1

    db.commit()
    db.refresh(user)
    return user


@router.post("/users/{user_id}/reset-password", response_model=UserRead)
def reset_password(
    user_id: int,
    payload: PasswordReset,
    actor: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    user = db.get(User, user_id)
    # Hide the super admin from admins, as the list and update do.
    hidden = user and user.role == UserRole.SUPER_ADMIN and actor.role != UserRole.SUPER_ADMIN
    if not user or user.id == actor.id or hidden:
        raise HTTPException(404, "User not found.")

    _ensure_can_manage(actor, user.role)

    user.password_hash = hash_password(payload.password)
    user.must_change_password = True
    user.token_version += 1
    db.commit()
    db.refresh(user)
    return user


# --- Clients -----------------------------------------------------------------


@router.get("/clients", response_model=list[ClientRead])
def list_clients(
    include_inactive: bool = False,
    user: User = Depends(require_roles(*PROJECT_CREATORS)),
    db: Session = Depends(get_db),
):
    query = select(Client).order_by(Client.name)
    if not include_inactive or user.role == SUPERVISOR:
        query = query.where(Client.is_active.is_(True))
    return list(db.scalars(query).all())


@router.post("/clients", response_model=ClientRead, status_code=status.HTTP_201_CREATED)
def create_client(
    payload: ClientCreate,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    client = Client(**payload.model_dump())
    client.name = client.name.strip()
    db.add(client)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A client with this name already exists.")

    db.refresh(client)
    return client


@router.patch("/clients/{client_id}", response_model=ClientRead)
def update_client(
    client_id: int,
    payload: ClientUpdate,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(404, "Client not found.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is None and field in ("name", "is_active"):
            continue
        setattr(client, field, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A client with this name already exists.")

    db.refresh(client)
    return client
