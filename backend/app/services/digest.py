"""The daily summary email for admins and people outside the app.

Admins (with "daily summary" on) get links into the app; outside
recipients such as owners and partners get the same summary without links.
Every recipient gets their own email, so nobody sees the other addresses.
"""

import logging
from datetime import date, datetime, time, timedelta, timezone
from html import escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.models.digest import AppSetting, DigestRecipient, DigestRun
from app.models.project import Project, ProjectStatus
from app.models.user import User, UserRole
from app.schemas.project import ProjectRead
from app.services import mailer, notifications

logger = logging.getLogger(__name__)

SETTINGS_KEY = "digest"
# A scheduled summary still goes out this long after its time (e.g. the
# worker was down at 07:00), but not later in the day.
CATCH_UP = timedelta(hours=6)

SEVERITY_TITLES = {
    "overdue": "Needs action now",
    "warning": "Coming up",
    "info": "On the horizon",
}


# --- Settings -------------------------------------------------------------------


def default_settings() -> dict:
    return {
        "enabled": True,
        "send_time": settings.digest_default_time,
        "timezone": settings.digest_default_timezone,
        # Include "info" items (stages starting soon, orders without a date).
        "include_upcoming": True,
        "include_progress": True,
        # Send even when nothing needs attention.
        "send_when_empty": False,
    }


def get_settings(db: Session) -> dict:
    row = db.get(AppSetting, SETTINGS_KEY)
    return {**default_settings(), **(row.value if row else {})}


def save_settings(db: Session, values: dict, user_id: int | None) -> dict:
    merged = {**get_settings(db), **values}
    row = db.get(AppSetting, SETTINGS_KEY)
    if row is None:
        db.add(AppSetting(key=SETTINGS_KEY, value=merged, updated_by_id=user_id))
    else:
        row.value = merged
        row.updated_by_id = user_id
    db.commit()
    return merged


def zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def parse_time(value: str) -> time:
    hours, minutes = value.split(":")
    return time(int(hours), int(minutes))


def next_run_at(config: dict, now: datetime | None = None) -> datetime | None:
    if not config["enabled"]:
        return None
    tz = zone(config["timezone"])
    now = (now or datetime.now(timezone.utc)).astimezone(tz)
    at = datetime.combine(now.date(), parse_time(config["send_time"]), tz)
    return at if at > now else at + timedelta(days=1)


# --- Recipients -----------------------------------------------------------------


def internal_recipients(db: Session) -> list[User]:
    return list(
        db.scalars(
            select(User)
            .where(
                User.role.in_((UserRole.SUPER_ADMIN, UserRole.ADMIN)),
                User.is_active.is_(True),
                User.receive_digest.is_(True),
            )
            .order_by(User.full_name)
        ).all()
    )


def external_recipients(db: Session) -> list[DigestRecipient]:
    return list(
        db.scalars(
            select(DigestRecipient)
            .where(DigestRecipient.is_active.is_(True))
            .order_by(DigestRecipient.name)
        ).all()
    )


# --- Content --------------------------------------------------------------------


def _project_rows(db: Session) -> list[dict]:
    projects = db.scalars(
        select(Project)
        .options(selectinload(Project.stages), selectinload(Project.baseline_photos))
        .where(Project.status == ProjectStatus.ACTIVE)
        .order_by(Project.name)
    ).all()

    rows = []
    for project in projects:
        read = ProjectRead.model_validate(project)
        current = [stage.name for stage in project.stages if stage.status == "in_progress"]
        upcoming = next(
            (stage for stage in project.stages if stage.status == "planned"), None
        )
        rows.append(
            {
                "id": project.id,
                "name": project.name,
                "code": project.code,
                "client": project.client_name,
                "progress": read.progress_percent,
                "current": ", ".join(current) or "—",
                "next": upcoming.name if upcoming else "—",
                "next_start": upcoming.planned_start_date if upcoming else None,
                "due": project.expected_completion_date,
            }
        )
    return rows


def build(db: Session, config: dict | None = None, today: date | None = None) -> dict:
    """Everything the email needs; rendered per recipient by render()."""
    config = config or get_settings(db)
    today = today or datetime.now(zone(config["timezone"])).date()

    items = notifications.collect(db, UserRole.ADMIN, None, today)
    if not config["include_upcoming"]:
        items = [item for item in items if item["severity"] != "info"]

    return {
        "date": today,
        "items": items,
        "projects": _project_rows(db) if config["include_progress"] else [],
        "counts": {
            severity: sum(1 for item in items if item["severity"] == severity)
            for severity in SEVERITY_TITLES
        },
    }


def _url(path: str) -> str:
    return settings.app_base_url.rstrip("/") + path


def _fmt(value: date | None) -> str:
    return f"{value:%d %b %Y}" if value else "—"


def subject(content: dict) -> str:
    counts = content["counts"]
    parts = []
    if counts["overdue"]:
        parts.append(f"{counts['overdue']} need action")
    if counts["warning"]:
        parts.append(f"{counts['warning']} coming up")
    summary = ", ".join(parts) or "nothing urgent"
    return f"BuildPulse daily summary {content['date']:%d %b}: {summary}"


def render(content: dict, *, recipient_name: str, with_links: bool) -> tuple[str, str]:
    """Return (plain text, HTML) for one recipient."""
    items_by_severity = {
        severity: [item for item in content["items"] if item["severity"] == severity]
        for severity in SEVERITY_TITLES
    }
    day = f"{content['date']:%A %d %B %Y}"

    # Plain text.
    lines = [f"Hello {recipient_name},", "", f"Here is where things stand on {day}.", ""]
    if not content["items"]:
        lines += ["Nothing needs attention today.", ""]
    for severity, title in SEVERITY_TITLES.items():
        group = items_by_severity[severity]
        if not group:
            continue
        lines += [f"{title.upper()} ({len(group)})", ""]
        for item in group:
            project = f"[{item['project_name']}] " if item["project_name"] else ""
            lines.append(f"- {project}{item['title']}")
            lines.append(f"  {item['detail']}")
            if with_links and item["link"]:
                lines.append(f"  {_url(item['link'])}")
        lines.append("")
    if content["projects"]:
        lines += ["ACTIVE PROJECTS", ""]
        for row in content["projects"]:
            lines.append(f"- {row['name']} ({row['code']}), {row['client']}: {row['progress']}% done")
            lines.append(f"  Now: {row['current']}. Next: {row['next']}"
                         + (f" from {_fmt(row['next_start'])}" if row["next_start"] else "")
                         + f". Completion: {_fmt(row['due'])}.")
        lines.append("")
    if with_links:
        lines.append(f"Open BuildPulse: {_url('/')}")
        lines.append("Turn this email off under My account.")
    else:
        lines.append("You receive this summary because an admin added you to the list.")
    text = "\n".join(lines)

    # HTML (inline styles; email clients ignore stylesheets).
    colors = {"overdue": "#b91c1c", "warning": "#b45309", "info": "#334155"}
    parts = [
        '<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:680px;margin:0 auto">',
        f'<h2 style="margin:0 0 4px">Daily summary</h2>',
        f'<p style="margin:0 0 16px;color:#475569">{escape(day)}</p>',
        f"<p>Hello {escape(recipient_name)},</p>",
    ]
    if not content["items"]:
        parts.append("<p>Nothing needs attention today.</p>")
    for severity, title in SEVERITY_TITLES.items():
        group = items_by_severity[severity]
        if not group:
            continue
        parts.append(
            f'<h3 style="margin:20px 0 8px;color:{colors[severity]}">{title} ({len(group)})</h3>'
            '<ul style="padding-left:18px;margin:0">'
        )
        for item in group:
            heading = escape(item["title"])
            if with_links and item["link"]:
                heading = f'<a href="{escape(_url(item["link"]))}" style="color:#0f172a">{heading}</a>'
            project = (
                f'<span style="color:#64748b">{escape(item["project_name"])} · </span>'
                if item["project_name"] else ""
            )
            parts.append(
                f'<li style="margin-bottom:8px">{project}<strong>{heading}</strong>'
                f'<br><span style="color:#475569">{escape(item["detail"])}</span></li>'
            )
        parts.append("</ul>")
    if content["projects"]:
        parts.append(
            '<h3 style="margin:24px 0 8px">Active projects</h3>'
            '<table style="border-collapse:collapse;width:100%;font-size:14px">'
            '<tr style="text-align:left;color:#64748b">'
            '<th style="padding:6px;border-bottom:1px solid #e2e8f0">Project</th>'
            '<th style="padding:6px;border-bottom:1px solid #e2e8f0">Done</th>'
            '<th style="padding:6px;border-bottom:1px solid #e2e8f0">Now</th>'
            '<th style="padding:6px;border-bottom:1px solid #e2e8f0">Next</th>'
            '<th style="padding:6px;border-bottom:1px solid #e2e8f0">Completion</th></tr>'
        )
        for row in content["projects"]:
            name = escape(row["name"])
            if with_links:
                name = f'<a href="{escape(_url(f"/projects/{row["id"]}"))}" style="color:#0f172a">{name}</a>'
            next_stage = escape(row["next"]) + (
                f'<br><span style="color:#64748b">from {_fmt(row["next_start"])}</span>'
                if row["next_start"] else ""
            )
            parts.append(
                "<tr>"
                f'<td style="padding:6px;border-bottom:1px solid #f1f5f9"><strong>{name}</strong>'
                f'<br><span style="color:#64748b">{escape(row["client"])}</span></td>'
                f'<td style="padding:6px;border-bottom:1px solid #f1f5f9">{row["progress"]}%</td>'
                f'<td style="padding:6px;border-bottom:1px solid #f1f5f9">{escape(row["current"])}</td>'
                f'<td style="padding:6px;border-bottom:1px solid #f1f5f9">{next_stage}</td>'
                f'<td style="padding:6px;border-bottom:1px solid #f1f5f9">{_fmt(row["due"])}</td>'
                "</tr>"
            )
        parts.append("</table>")
    footer = (
        f'<a href="{escape(_url("/"))}">Open BuildPulse</a> · Turn this email off under My account.'
        if with_links
        else "You receive this summary because an admin added you to the list."
    )
    parts.append(f'<p style="margin-top:24px;font-size:12px;color:#64748b">{footer}</p></div>')
    return text, "".join(parts)


# --- Sending --------------------------------------------------------------------


def send(
    db: Session,
    *,
    trigger: str,
    triggered_by: User | None = None,
    scheduled_for: date | None = None,
    only_to: User | None = None,
) -> DigestRun:
    """Send the summary and record the run.

    trigger: "scheduled" (needs scheduled_for; a date is sent only once),
    "manual" (everyone, now) or "test" (only_to, typically the admin).
    """
    config = get_settings(db)
    run = DigestRun(
        trigger=trigger,
        status="sending",
        scheduled_for=scheduled_for,
        triggered_by_id=triggered_by.id if triggered_by else None,
    )
    db.add(run)
    try:
        db.commit()
    except IntegrityError:
        # Another worker already took this date.
        db.rollback()
        existing = db.scalar(select(DigestRun).where(DigestRun.scheduled_for == scheduled_for))
        return existing

    content = build(db, config)
    run.item_count = len(content["items"])

    if only_to is not None:
        recipients = [(only_to.full_name, only_to.email, True)]
    else:
        recipients = [(user.full_name, user.email, True) for user in internal_recipients(db)]
        seen = {email.lower() for _, email, _ in recipients}
        recipients += [
            (person.name, person.email, False)
            for person in external_recipients(db)
            if person.email.lower() not in seen
        ]

    def finish(status: str, error: str | None = None) -> DigestRun:
        run.status = status
        run.error = error
        run.finished_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(run)
        return run

    if not recipients:
        return finish("skipped", "There is nobody on the list.")

    if trigger == "scheduled" and not content["items"] and not config["send_when_empty"]:
        return finish("skipped", "Nothing needed attention.")

    if not mailer.is_configured():
        return finish("failed", "Email is not set up. Add SMTP_HOST and MAIL_FROM to .env.")

    title = subject(content)
    failures = []
    for name, email, with_links in recipients:
        text, html = render(content, recipient_name=name, with_links=with_links)
        try:
            mailer.send_email(to=[email], subject=title, body=text, html=html)
        except Exception as exc:  # noqa: BLE001 - keep going for the others
            logger.warning("Daily summary to %s failed: %s", email, exc)
            failures.append(f"{email}: {exc}")

    run.recipient_count = len(recipients)
    run.failed_count = len(failures)

    if not failures:
        return finish("sent")
    if len(failures) == len(recipients):
        return finish("failed", "\n".join(failures)[:4000])
    return finish("partial", "\n".join(failures)[:4000])


def send_if_due(db: Session, now: datetime | None = None) -> DigestRun | None:
    """Called every few minutes by Celery beat."""
    config = get_settings(db)
    if not config["enabled"]:
        return None

    tz = zone(config["timezone"])
    now = (now or datetime.now(timezone.utc)).astimezone(tz)
    due_at = datetime.combine(now.date(), parse_time(config["send_time"]), tz)

    if not (due_at <= now < due_at + CATCH_UP):
        return None

    if db.scalar(select(DigestRun.id).where(DigestRun.scheduled_for == now.date())):
        return None

    return send(db, trigger="scheduled", scheduled_for=now.date())
