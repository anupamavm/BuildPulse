"""Construction intelligence (Phase 3): progress trends, recurring delays,
stage schedule health and AI weekly summaries for one project.

Built from daily report content, so it is open to the roles that can read
daily reports (not employees).
"""

import logging
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import (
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
from app.services import ai, insights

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
