"""Action items worked out from current data, for the bell, the dashboard
and the daily summary email.

Nothing is stored: each item disappears once the underlying work is done
(order placed, report approved, stage started...).
"""

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.models.procurement import Material, MaterialOrder
from app.models.project import Project, ProjectStatus
from app.models.report import DailyReport, ReportStatus
from app.models.user import Client, ProjectMember, User, UserRole
from app.models.weekly_summary import WeeklySummary
from app.services import procurement
from app.services.insights import HAS_CONTENT

MANAGER_ROLES = {UserRole.SUPER_ADMIN, UserRole.ADMIN}
AUTHOR_ROLES = {UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPERVISOR}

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


def collect(
    db: Session,
    role: UserRole,
    scope=None,
    today: date | None = None,
) -> list[dict]:
    """Items for someone with this role, limited to projects matching scope
    (a SQL condition from project_scope, or None for every project)."""
    today = today or date.today()
    soon = today + timedelta(days=settings.order_reminder_days)
    items: list[dict] = []

    project_query = (
        select(Project)
        .options(selectinload(Project.stages))
        .where(Project.status == ProjectStatus.ACTIVE)
    )
    if scope is not None:
        project_query = project_query.where(scope)
    projects = list(db.scalars(project_query).all())
    project_ids = [project.id for project in projects]
    by_id = {project.id: project for project in projects}

    # --- Material orders (managers place orders) ---------------------------
    if role in MANAGER_ROLES and project_ids:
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
        if role in MANAGER_ROLES:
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

        if role in AUTHOR_ROLES:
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
                        report.review_comment or "It was returned for changes.",
                        f"/reports/{report.id}",
                        report.report_date,
                        project,
                    )
                )

    # --- Projects without a supervisor (e.g. after a deactivation) ----------
    if role in MANAGER_ROLES and project_ids:
        supervised = set(
            db.scalars(
                select(ProjectMember.project_id)
                .join(User, User.id == ProjectMember.user_id)
                .where(
                    ProjectMember.project_id.in_(project_ids),
                    User.role == UserRole.SUPERVISOR,
                    User.is_active.is_(True),
                )
            ).all()
        )
        for project in projects:
            if project.id not in supervised:
                items.append(
                    _item(
                        f"no-supervisor-{project.id}",
                        "warning",
                        "project",
                        f"{project.name} has no site supervisor",
                        "Assign an active supervisor under Team so reports keep coming in.",
                        f"/projects/{project.id}#team",
                        None,
                        project,
                    )
                )

    # --- Weekly client update (managers) --------------------------------------
    # Last week had reports, the client has an email, and nothing was sent.
    if role in MANAGER_ROLES and project_ids:
        last_week = today - timedelta(days=today.weekday() + 7)
        reported = dict(
            db.execute(
                select(DailyReport.project_id, func.count())
                .where(
                    DailyReport.project_id.in_(project_ids),
                    DailyReport.report_date >= last_week,
                    DailyReport.report_date < last_week + timedelta(days=7),
                    HAS_CONTENT,
                )
                .group_by(DailyReport.project_id)
            ).all()
        )
        sent = set(
            db.scalars(
                select(WeeklySummary.project_id).where(
                    WeeklySummary.project_id.in_(project_ids),
                    WeeklySummary.week_start == last_week,
                    WeeklySummary.sent_at.is_not(None),
                )
            ).all()
        )
        clients = {
            client.id: client
            for client in db.scalars(
                select(Client).where(
                    Client.id.in_({p.client_id for p in projects if p.client_id}),
                    Client.email.is_not(None),
                )
            ).all()
        }
        for project in projects:
            client = clients.get(project.client_id)
            if project.id in sent or project.id not in reported or not client:
                continue
            items.append(
                _item(
                    f"client-update-{project.id}-{last_week:%Y%m%d}",
                    "info",
                    "client_update",
                    f"Send last week's update to {client.name}",
                    f"Week of {last_week:%d %b}: {reported[project.id]} daily report"
                    f"{'s' if reported[project.id] != 1 else ''}. Write or review the "
                    "weekly summary, then send it to the client.",
                    f"/projects/{project.id}/insights#weekly-summary",
                    None,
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
