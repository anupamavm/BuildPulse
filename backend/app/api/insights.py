"""Construction intelligence (Phase 3): progress trends, recurring delays,
stage schedule health and AI weekly summaries for one project.

Built from daily report content, so it is open to the roles that can read
daily reports (not employees).
"""

import logging
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import (
    MANAGERS,
    REPORT_READERS,
    ensure_role,
    get_accessible_project,
    get_current_user,
    project_scope,
)
from app.database import get_db
from app.models.project import Project
from app.models.user import User
from app.models.weekly_summary import WeeklySummary
from app.services import ai, client_email, insights, mailer

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1/projects",
    tags=["Construction intelligence"],
    dependencies=[Depends(get_current_user)],
)


# Across projects, so it can't sit under /projects/{project_id}.
portfolio_router = APIRouter(
    prefix="/api/v1/portfolio",
    tags=["Construction intelligence"],
    dependencies=[Depends(get_current_user)],
)


@portfolio_router.get("")
def portfolio(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Health of every active or on-hold project the user can see:
    schedule, reporting, approvals, stages and recurring delays."""
    ensure_role(user, REPORT_READERS)
    return insights.portfolio(db, scope=project_scope(user))


class WeeklySummaryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    week_start: date
    content: insights.WeeklySummaryContent
    report_count: int
    generated_by: str | None
    edited_by: str | None = None
    sent_at: datetime | None = None
    sent_by: str | None = None
    sent_to: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class WeeklySummaryRequest(BaseModel):
    # Any day of the week; the summary covers its Monday to Sunday.
    week_start: date


def _project(db: Session, user: User, project_id: int) -> Project:
    ensure_role(user, REPORT_READERS)
    get_accessible_project(db, user, project_id)
    return db.scalar(
        select(Project).options(selectinload(Project.stages)).where(Project.id == project_id)
    )


@router.get("/{project_id}/insights")
def project_insights(
    project_id: int,
    weeks: int = Query(insights.DEFAULT_WEEKS, ge=insights.MIN_WEEKS, le=insights.MAX_WEEKS),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Week-by-week activity, recurring delays and stage schedule health."""
    project = _project(db, user, project_id)
    return insights.project_insights(db, project, weeks=weeks)


@router.get("/{project_id}/weekly-summaries", response_model=list[WeeklySummaryRead])
def list_weekly_summaries(
    project_id: int,
    limit: int = Query(12, ge=1, le=52),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _project(db, user, project_id)
    return db.scalars(
        select(WeeklySummary)
        .where(WeeklySummary.project_id == project_id)
        .order_by(WeeklySummary.week_start.desc())
        .limit(limit)
    ).all()


@router.post("/{project_id}/weekly-summaries", response_model=WeeklySummaryRead)
def generate_weekly_summary(
    project_id: int,
    payload: WeeklySummaryRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Write (or rewrite) the AI summary of one week from its daily reports."""
    project = _project(db, user, project_id)

    if payload.week_start > date.today():
        raise HTTPException(422, "That week hasn't started yet.")

    try:
        return insights.generate_weekly_summary(
            db, project, payload.week_start, generated_by=user.full_name
        )
    except insights.NoReportsError as exc:
        raise HTTPException(422, str(exc))
    except ai.AIConfigError as exc:
        raise HTTPException(503, str(exc))
    except Exception as exc:
        logger.exception("Weekly summary failed for project %s", project_id)
        status_code = getattr(exc, "status_code", None)
        if status_code in (429, 500, 502, 503, 504):
            detail = "The AI service is busy right now. Please try again in a minute."
        elif status_code in (400, 401, 403):
            detail = "The AI service rejected the request. Check the API key and model settings."
        else:
            detail = "The weekly summary could not be written. Please try again."
        raise HTTPException(502, detail)


# --- Editing and sending to the client --------------------------------------


def _summary(db: Session, project_id: int, summary_id: int) -> WeeklySummary:
    summary = db.scalar(
        select(WeeklySummary).where(
            WeeklySummary.id == summary_id, WeeklySummary.project_id == project_id
        )
    )
    if not summary:
        raise HTTPException(404, "Weekly summary not found.")
    return summary



class WeeklySummaryEdit(BaseModel):
    summary: str = Field(max_length=4000)
    progress: list[str] = Field(default_factory=list, max_length=40)
    issues: list[str] = Field(default_factory=list, max_length=40)
    risks: list[str] = Field(default_factory=list, max_length=40)
    next_week_focus: list[str] = Field(default_factory=list, max_length=40)


@router.put("/{project_id}/weekly-summaries/{summary_id}", response_model=WeeklySummaryRead)
def edit_weekly_summary(
    project_id: int,
    summary_id: int,
    payload: WeeklySummaryEdit,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Correct the AI text before it goes to the client."""
    _project(db, user, project_id)
    summary = _summary(db, project_id, summary_id)
    clean = {
        key: [item.strip()[:1000] for item in value if item.strip()]
        if isinstance(value, list) else value.strip()
        for key, value in payload.model_dump().items()
    }
    summary.content = insights.WeeklySummaryContent.model_validate(clean).model_dump()
    summary.edited_by = user.full_name
    db.commit()
    db.refresh(summary)
    return summary


@router.get("/{project_id}/weekly-summaries/{summary_id}/email")
def weekly_summary_email_preview(
    project_id: int,
    summary_id: int,
    include_issues: bool = True,
    include_risks: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """The client email as it would go out, and who it would go to."""
    ensure_role(user, MANAGERS)
    project = _project(db, user, project_id)
    summary = _summary(db, project_id, summary_id)
    recipients = client_email.default_recipients(db, project)
    content = client_email.build(
        project, summary, include_issues=include_issues, include_risks=include_risks
    )
    text, html = client_email.render(
        content,
        recipient_name=recipients[0]["name"] if recipients else None,
        sender=user.full_name + (f", {user.job_title}" if user.job_title else ""),
    )
    return {
        "subject": client_email.subject(content),
        "text": text,
        "html": html,
        "default_recipients": recipients,
        "mail_configured": mailer.is_configured(),
        "reply_to": user.email,
    }


class SendSummaryRequest(BaseModel):
    recipients: list[EmailStr] = Field(min_length=1, max_length=client_email.MAX_RECIPIENTS)
    include_issues: bool = True
    include_risks: bool = False


@router.post("/{project_id}/weekly-summaries/{summary_id}/send")
def send_weekly_summary(
    project_id: int,
    summary_id: int,
    payload: SendSummaryRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ensure_role(user, MANAGERS)
    project = _project(db, user, project_id)
    summary = _summary(db, project_id, summary_id)
    try:
        result = client_email.send(
            db,
            project,
            summary,
            recipients=[str(email) for email in payload.recipients],
            sender=user,
            include_issues=payload.include_issues,
            include_risks=payload.include_risks,
        )
    except client_email.SendError as exc:
        raise HTTPException(503 if "not set up" in str(exc) else 422, str(exc))

    if not result["sent"]:
        raise HTTPException(
            502,
            "The email could not be sent: "
            + "; ".join(f"{f['email']}: {f['error']}" for f in result["failed"]),
        )
    return {**result, "summary": WeeklySummaryRead.model_validate(summary)}
