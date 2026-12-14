"""Daily summary email: settings, outside recipients, preview and sending."""

import re

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import MANAGERS, require_roles
from app.database import get_db
from app.models.digest import DigestRecipient, DigestRun
from app.models.user import User
from app.services import digest, mailer

router = APIRouter(
    prefix="/api/v1/digest",
    tags=["Daily summary"],
    dependencies=[Depends(require_roles(*MANAGERS))],
)

TIME_PATTERN = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class DigestSettings(BaseModel):
    enabled: bool
    send_time: str
    timezone: str = Field(max_length=60)
    include_upcoming: bool
    include_progress: bool
    send_when_empty: bool

    @field_validator("send_time")
    @classmethod
    def valid_time(cls, value: str) -> str:
        if not TIME_PATTERN.match(value):
            raise ValueError("Use 24-hour time, e.g. 07:00.")
        return value

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str) -> str:
        if digest.zone(value).key != value:
            raise ValueError("Unknown time zone. Use a name like Asia/Colombo.")
        return value


class RecipientWrite(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    label: str | None = Field(default=None, max_length=60)
    is_active: bool = True


class RecipientUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    label: str | None = Field(default=None, max_length=60)
    is_active: bool | None = None


def _recipient(person: DigestRecipient) -> dict:
    return {
        "id": person.id,
        "name": person.name,
        "email": person.email,
        "label": person.label,
        "is_active": person.is_active,
    }


def _run(run: DigestRun) -> dict:
    return {
        "id": run.id,
        "trigger": run.trigger,
        "status": run.status,
        "scheduled_for": run.scheduled_for,
        "recipient_count": run.recipient_count,
        "failed_count": run.failed_count,
        "item_count": run.item_count,
        "error": run.error,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
    }


@router.get("")
def digest_overview(db: Session = Depends(get_db)):
    config = digest.get_settings(db)
    runs = db.scalars(select(DigestRun).order_by(DigestRun.started_at.desc()).limit(15)).all()
    recipients = db.scalars(select(DigestRecipient).order_by(DigestRecipient.name)).all()
    return {
        "settings": config,
        "next_run_at": digest.next_run_at(config),
        "mail_configured": mailer.is_configured(),
        "internal_recipients": [
            {"id": user.id, "name": user.full_name, "email": user.email, "role": user.role}
            for user in digest.internal_recipients(db)
        ],
        "recipients": [_recipient(person) for person in recipients],
        "runs": [_run(run) for run in runs],
    }


@router.put("/settings")
def update_settings(
    payload: DigestSettings,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    config = digest.save_settings(db, payload.model_dump(), user.id)
    return {"settings": config, "next_run_at": digest.next_run_at(config)}


@router.post("/recipients", status_code=status.HTTP_201_CREATED)
def add_recipient(
    payload: RecipientWrite,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    person = DigestRecipient(
        name=payload.name.strip(),
        email=payload.email.lower(),
        label=(payload.label or "").strip() or None,
        is_active=payload.is_active,
        created_by_id=user.id,
    )
    db.add(person)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already on the list.")
    db.refresh(person)
    return _recipient(person)


@router.patch("/recipients/{recipient_id}")
def update_recipient(
    recipient_id: int,
    payload: RecipientUpdate,
    db: Session = Depends(get_db),
):
    person = db.get(DigestRecipient, recipient_id)
    if not person:
        raise HTTPException(404, "Recipient not found.")

    changes = payload.model_dump(exclude_unset=True)
    if changes.get("name"):
        person.name = changes["name"].strip()
    if changes.get("email"):
        person.email = changes["email"].lower()
    if "label" in changes:
        person.label = (changes["label"] or "").strip() or None
    if changes.get("is_active") is not None:
        person.is_active = changes["is_active"]

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already on the list.")
    db.refresh(person)
    return _recipient(person)


@router.delete("/recipients/{recipient_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_recipient(recipient_id: int, db: Session = Depends(get_db)):
    person = db.get(DigestRecipient, recipient_id)
    if not person:
        raise HTTPException(404, "Recipient not found.")
    db.delete(person)
    db.commit()


@router.get("/preview")
def preview(
    audience: str = "internal",
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    """The summary as it would go out right now."""
    content = digest.build(db)
    internal = audience != "external"
    text, html = digest.render(
        content,
        recipient_name=user.full_name if internal else "(owner or partner)",
        with_links=internal,
    )
    return {
        "subject": digest.subject(content),
        "text": text,
        "html": html,
        "item_count": len(content["items"]),
    }


class SendRequest(BaseModel):
    # True: only to the signed-in admin. False: everyone on the list.
    test: bool = True


@router.post("/send")
def send_now(
    payload: SendRequest,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    if not mailer.is_configured():
        raise HTTPException(503, "Email is not set up. Add SMTP_HOST and MAIL_FROM to .env.")

    run = digest.send(
        db,
        trigger="test" if payload.test else "manual",
        triggered_by=user,
        only_to=user if payload.test else None,
    )
    return _run(run)
