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
# Past this many tracked keys, expired ones are swept so a flood of made-up
# emails can't grow memory without limit.
_SWEEP_AT = 10_000
_failed: dict[str, deque] = defaultdict(deque)

# Checked when the email is unknown, so a wrong email takes as long as a
# wrong password and response times don't reveal who has an account.
_dummy_hash: str | None = None


def _expire(key: str, cutoff: float) -> int:
    attempts = _failed.get(key)
    if attempts is None:
        return 0
    while attempts and attempts[0] < cutoff:
        attempts.popleft()
    if not attempts:
        del _failed[key]
        return 0
    return len(attempts)


def _too_many(key: str) -> bool:
    return _expire(key, time.monotonic() - _ATTEMPT_WINDOW_SECONDS) >= _MAX_ATTEMPTS


def _record_failure(keys: tuple[str, ...]) -> None:
    now = time.monotonic()
    if len(_failed) >= _SWEEP_AT:
        cutoff = now - _ATTEMPT_WINDOW_SECONDS
        for key in list(_failed):
            _expire(key, cutoff)
    for key in keys:
        _failed[key].append(now)


def _client_address(request: Request) -> str:
    """The visitor's address, for the per-address limit.

    In production every request comes through Cloudflare, which sets
    CF-Connecting-IP to the visitor's real address and can't be made to
    pass on a forged one. X-Forwarded-For isn't used: its first entry is
    whatever the visitor sent, and uvicorn (trusting all proxies) would
    report that as the client. Without Cloudflare (local development) the
    direct connection is used.
    """
    forwarded = request.headers.get("cf-connecting-ip", "").strip()
    if forwarded:
        return forwarded[:64]
    return request.client.host if request.client else "unknown"


def _password_matches(user: User | None, password: str) -> bool:
    global _dummy_hash
    if user is None:
        if _dummy_hash is None:
            _dummy_hash = security.hash_password("not-a-real-password")
        security.verify_password(password, _dummy_hash)
        return False
    return security.verify_password(password, user.password_hash)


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
    keys = (f"email:{email}", f"ip:{_client_address(request)}")

    if any(_too_many(key) for key in keys):
        raise HTTPException(
            429, "Too many failed sign-in attempts. Try again in 15 minutes."
        )

    user = db.scalar(select(User).where(func.lower(User.email) == email))

    # Check the password first so inactive accounts take as long as others.
    if not _password_matches(user, payload.password) or not user.is_active:
        _record_failure(keys)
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
