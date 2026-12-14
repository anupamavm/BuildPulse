"""Action items for the signed-in user, worked out from current data.

Nothing is stored: each item disappears once the underlying work is done
(order placed, report approved, stage started...).
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import MANAGERS, SUPERVISOR, get_current_user, project_scope
from app.config import settings
from app.database import get_db
from app.models.procurement import Material, MaterialOrder
from app.models.project import Project, ProjectStatus
from app.models.report import DailyReport, ReportStatus
from app.models.user import User
from app.services import procurement

router = APIRouter(prefix="/api/v1", tags=["Notifications"])

SEVERITY_ORDER = {"overdue": 0, "warning": 1, "info": 2}


def _item(key, severity, kind, title, detail, link, due=None, project=None):
    return {
        "id": key,
        "severity": severity,
        "kind": kind,
        "title": title,
        "detail": detail,
        "link": link,
        "due_date": due,
        "project_id": project.id if project else None,
        "project_name": project.name if project else None,
    }


def _days(delta: int) -> str:
    if delta == 0:
        return "today"
    if delta == 1:
        return "tomorrow"
    if delta == -1:
        return "yesterday"
    return f"in {delta} days" if delta > 0 else f"{-delta} days ago"


@router.get("/notifications")
def list_notifications(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    today = date.today()
    soon = today + timedelta(days=settings.order_reminder_days)
    items: list[dict] = []

    project_query = (
        select(Project)
        .options(selectinload(Project.stages))
        .where(Project.status == ProjectStatus.ACTIVE)
    )
    scope = project_scope(user)
    if scope is not None:
        project_query = project_query.where(scope)
    projects = list(db.scalars(project_query).all())
    project_ids = [project.id for project in projects]
    by_id = {project.id: project for project in projects}

    # --- Material orders (managers place orders) ---------------------------
    if user.role in MANAGERS and project_ids:
        orders = db.scalars(
            select(MaterialOrder)
            .options(
                selectinload(MaterialOrder.material).selectinload(Material.default_vendor),
                selectinload(MaterialOrder.vendor),
                selectinload(MaterialOrder.stage),
            )
            .where(
                MaterialOrder.project_id.in_(project_ids),
                MaterialOrder.status.in_(("planned", "ordered")),
            )
        ).all()

        for order in orders:
            project = by_id[order.project_id]
            state = procurement.urgency(order, today)
            vendor = order.vendor or order.material.default_vendor
            what = (
                f"{procurement.format_quantity(order.quantity)} {order.material.unit} "
                f"{order.material.name}"
            )
            link = f"/projects/{project.id}#materials"

            if state in ("overdue", "due_soon"):
                deadline = procurement.order_by(order)
                needed = procurement.needed_on_site(order)
                for_stage = f" for {order.stage.name}" if order.stage else ""
                items.append(
                    _item(
                        f"order-{order.id}",
                        "overdue" if state == "overdue" else "warning",
                        "order",
                        f"Order {what}"
                        + (f" from {vendor.name}" if vendor else ""),
                        f"Order by {deadline:%d %b} ({_days((deadline - today).days)}) "
                        f"to have it on site by {needed:%d %b}{for_stage}. "
                        f"Lead time {procurement.lead_time(order)} days.",
                        link,
                        deadline,
                        project,
                    )
                )
            elif state == "late_delivery":
                needed = procurement.needed_on_site(order)
                items.append(
                    _item(
                        f"delivery-{order.id}",
                        "overdue",
                        "delivery",
                        f"Delivery of {what} is late",
                        f"It was needed on site by {needed:%d %b}. Chase "
                        + (vendor.name if vendor else "the vendor")
                        + " or mark it delivered.",
                        link,
                        needed,
                        project,
                    )
                )
            elif state == "unscheduled" and order.status == "planned":
                items.append(
                    _item(
                        f"order-date-{order.id}",
                        "info",
                        "order",
                        f"Set a date for {what}",
                        "Add a needed-by date or link it to a scheduled stage so "
                        "the order reminder can be worked out.",
                        link,
                        None,
                        project,
                    )
                )

    # --- Reports -------------------------------------------------------------
    if project_ids:
        if user.role in MANAGERS:
            waiting = db.scalars(
                select(DailyReport).where(
                    DailyReport.project_id.in_(project_ids),
                    DailyReport.status == ReportStatus.SUBMITTED,
                )
            ).all()
            for report in waiting:
                project = by_id[report.project_id]
                items.append(
                    _item(
                        f"report-{report.id}",
                        "warning",
                        "report",
                        f"Approve the {report.report_date:%d %b} report",
                        f"Submitted by {report.submitted_by or report.author_name}.",
                        f"/reports/{report.id}",
                        report.report_date,
                        project,
                    )
                )

        if user.role == SUPERVISOR:
            returned = db.scalars(
                select(DailyReport).where(
                    DailyReport.project_id.in_(project_ids),
                    DailyReport.status == ReportStatus.RETURNED,
                )
            ).all()
            for report in returned:
                project = by_id[report.project_id]
                items.append(
                    _item(
                        f"returned-{report.id}",
                        "warning",
                        "report",
                        f"The {report.report_date:%d %b} report needs changes",
                        report.review_comment or "The admin returned it.",
                        f"/reports/{report.id}",
                        report.report_date,
                        project,
                    )
                )

    # --- Stage schedule (everyone, for the projects they can see) -------------
    for project in projects:
        for stage in project.stages:
            link = f"/projects/{project.id}"
            start, end = stage.planned_start_date, stage.planned_end_date

            if stage.status == "completed":
                continue

            if end and end < today:
                items.append(
                    _item(
                        f"stage-late-{stage.id}",
                        "overdue",
                        "stage",
                        f"{stage.name} is behind schedule",
                        f"Planned to finish {end:%d %b} ({_days((end - today).days)}).",
                        link,
                        end,
                        project,
                    )
                )
            elif stage.status == "planned" and start and start < today:
                items.append(
                    _item(
                        f"stage-start-{stage.id}",
                        "warning",
                        "stage",
                        f"{stage.name} should have started",
                        f"Planned start was {start:%d %b}.",
                        link,
                        start,
                        project,
                    )
                )
            elif stage.status == "planned" and start and today <= start <= soon:
                items.append(
                    _item(
                        f"stage-next-{stage.id}",
                        "info",
                        "stage",
                        f"{stage.name} starts {_days((start - today).days)}",
                        f"Planned {start:%d %b}"
                        + (f" – {end:%d %b}" if end else "")
                        + ".",
                        link,
                        start,
                        project,
                    )
                )

    items.sort(
        key=lambda item: (
            SEVERITY_ORDER[item["severity"]],
            item["due_date"] or date.max,
        )
    )
    return items
