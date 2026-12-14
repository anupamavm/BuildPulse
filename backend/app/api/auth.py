import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.config import settings
from app.database import get_db
from app.models.user import User, UserRole
from app.schemas.account import PreferencesUpdate, UserRead
from app.services import security

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])

# Simple in-memory brute-force guard: per email and per client address.
_ATTEMPT_WINDOW_SECONDS = 15 * 60
_MAX_ATTEMPTS = 8
_failed: dict[str, deque] = defaultdict(deque)


def _too_many(key: str) -> bool:
    attempts = _failed[key]
    cutoff = time.monotonic() - _ATTEMPT_WINDOW_SECONDS

    while attempts and attempts[0] < cutoff:
        attempts.popleft()

    return len(attempts) >= _MAX_ATTEMPTS


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=200)


class LoginResponse(BaseModel):
    user: UserRead
    access_token: str
    token_type: str = "bearer"


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        settings.auth_cookie_name,
        token,
        max_age=settings.access_token_minutes * 60,
        httponly=True,
        secure=settings.auth_cookie_secure,
        samesite="lax",
        path="/",
    )


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    email = payload.email.strip().lower()
    client = request.client.host if request.client else "unknown"
    keys = (f"email:{email}", f"ip:{client}")

    if any(_too_many(key) for key in keys):
        raise HTTPException(
            429, "Too many failed sign-in attempts. Try again in 15 minutes."
        )

    user = db.scalar(select(User).where(func.lower(User.email) == email))

    if (
        not user
        or not user.is_active
        or not security.verify_password(payload.password, user.password_hash)
    ):
        now = time.monotonic()
        for key in keys:
            _failed[key].append(now)
        raise HTTPException(401, "Incorrect email or password.")

    _failed.pop(keys[0], None)

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    token = security.create_access_token(user.id, user.token_version)
    _set_session_cookie(response, token)

    return {"user": user, "access_token": token}


@router.post("/logout", status_code=204)
def logout():
    response = Response(status_code=204)
    response.delete_cookie(settings.auth_cookie_name, path="/")
    return response


@router.get("/me", response_model=UserRead)
def me(user: User = Depends(get_current_user)):
    return user


@router.patch("/me/preferences", response_model=UserRead)
def update_preferences(
    payload: PreferencesUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user.receive_digest = payload.receive_digest
    db.commit()
    db.refresh(user)
    return user


@router.post("/change-password", response_model=LoginResponse)
def change_password(
    payload: ChangePasswordRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if user.role == UserRole.SUPER_ADMIN:
        raise HTTPException(
            409,
            "The super admin password is managed in .env (SUPERADMIN_PASSWORD). "
            "Change it there and restart the API.",
        )

    if not security.verify_password(payload.current_password, user.password_hash):
        raise HTTPException(400, "Your current password is incorrect.")

    if payload.new_password == payload.current_password:
        raise HTTPException(400, "Choose a password you haven't used here.")

    user.password_hash = security.hash_password(payload.new_password)
    user.must_change_password = False
    # Sign out other sessions; this one gets a fresh token below.
    user.token_version += 1
    db.commit()
    db.refresh(user)

    token = security.create_access_token(user.id, user.token_version)
    _set_session_cookie(response, token)

    return {"user": user, "access_token": token}
