"""Weekly progress email to a project's client.

Never sent automatically: a manager reviews the (AI-written, editable)
weekly summary, previews the email and sends it. Clients have no account,
so the email has no links into the app. Every recipient gets their own
copy, and replies go to the person who sent it.
"""

import logging
from datetime import date, datetime, timedelta, timezone
from html import escape

from sqlalchemy.orm import Session

from app.models.project import Project
from app.models.user import Client, User
from app.models.weekly_summary import WeeklySummary
from app.schemas.project import ProjectRead
from app.services import mailer

logger = logging.getLogger(__name__)

MAX_RECIPIENTS = 10


class SendError(Exception):
    pass


def default_recipients(db: Session, project: Project) -> list[dict]:
    """The client's contact email, if the project's client has one."""
    client = db.get(Client, project.client_id) if project.client_id else None
    if not client or not client.email:
        return []
    return [{"name": client.contact_person or client.name, "email": client.email.lower()}]


def build(
    project: Project,
    summary: WeeklySummary,
    *,
    include_issues: bool,
    include_risks: bool,
) -> dict:
    content = summary.content or {}
    stages = sorted(project.stages, key=lambda s: s.sequence)
    upcoming = next((s for s in stages if s.status == "planned"), None)
    return {
        "project": project.name,
        "code": project.code,
        "client": project.client_name,
        "week_start": summary.week_start,
        "week_end": summary.week_start + timedelta(days=6),
        "progress_percent": ProjectRead.model_validate(project).progress_percent,
        "current_stages": [s.name for s in stages if s.status == "in_progress"],
        "next_stage": upcoming.name if upcoming else None,
        "completion": project.expected_completion_date,
        "summary": content.get("summary") or "",
        "sections": [
            (title, list(content.get(key) or []))
            for key, title, wanted in (
                ("progress", "Progress this week", True),
                ("issues", "Issues and delays", include_issues),
                ("risks", "Risks we are watching", include_risks),
                ("next_week_focus", "Planned for next week", True),
            )
            if wanted and content.get(key)
        ],
    }


def _fmt(value: date | None) -> str:
    return f"{value:%d %b %Y}" if value else "—"


def subject(content: dict) -> str:
    return f"{content['project']}: weekly progress, {content['week_start']:%d %b} – {content['week_end']:%d %b %Y}"


def render(content: dict, *, recipient_name: str | None, sender: str) -> tuple[str, str]:
    """Return (plain text, HTML) for one recipient."""
    greeting = f"Hello {recipient_name}," if recipient_name else "Hello,"
    week = f"{content['week_start']:%d %b} to {content['week_end']:%d %b %Y}"
    facts = [
        ("Overall progress", f"{content['progress_percent']}%"),
        ("Current stage", ", ".join(content["current_stages"]) or "—"),
        ("Next stage", content["next_stage"] or "—"),
        ("Planned completion", _fmt(content["completion"])),
    ]

    lines = [
        greeting,
        "",
        f"Here is the progress update for {content['project']} ({content['code']}) for the week of {week}.",
        "",
    ]
    if content["summary"]:
        lines += [content["summary"], ""]
    lines += [f"{label}: {value}" for label, value in facts] + [""]
    for title, items in content["sections"]:
        lines += [title.upper()] + [f"- {item}" for item in items] + [""]
    lines += ["Reply to this email with any questions.", "", sender]
    text = "\n".join(lines)

    parts = [
        '<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:640px;margin:0 auto">',
        f'<h2 style="margin:0 0 4px">{escape(content["project"])}</h2>',
        f'<p style="margin:0 0 16px;color:#475569">Weekly progress · {escape(week)}</p>',
        f"<p>{escape(greeting)}</p>",
    ]
    if content["summary"]:
        parts.append(f'<p style="line-height:1.5">{escape(content["summary"])}</p>')
    parts.append('<table style="border-collapse:collapse;margin:16px 0;font-size:14px">')
    for label, value in facts:
        parts.append(
            f'<tr><td style="padding:4px 16px 4px 0;color:#64748b">{escape(label)}</td>'
            f'<td style="padding:4px 0"><strong>{escape(value)}</strong></td></tr>'
        )
    parts.append("</table>")
    for title, items in content["sections"]:
        parts.append(f'<h3 style="margin:20px 0 6px;font-size:16px">{escape(title)}</h3>')
        parts.append('<ul style="padding-left:18px;margin:0;line-height:1.5">')
        parts += [f"<li>{escape(item)}</li>" for item in items]
        parts.append("</ul>")
    parts.append(
        '<p style="margin-top:24px">Reply to this email with any questions.</p>'
        f'<p style="color:#475569">{escape(sender)}</p></div>'
    )
    return text, "".join(parts)


def send(
    db: Session,
    project: Project,
    summary: WeeklySummary,
    *,
    recipients: list[str],
    sender: User,
    include_issues: bool,
    include_risks: bool,
) -> dict:
    """Email each recipient separately and record who got it."""
    if not mailer.is_configured():
        raise SendError("Email is not set up. Add SMTP_HOST and MAIL_FROM to .env.")

    emails = list(dict.fromkeys(email.strip().lower() for email in recipients if email.strip()))
    if not emails:
        raise SendError("Add at least one recipient.")
    if len(emails) > MAX_RECIPIENTS:
        raise SendError(f"Send to at most {MAX_RECIPIENTS} people at a time.")

    names = {r["email"]: r["name"] for r in default_recipients(db, project)}
    content = build(project, summary, include_issues=include_issues, include_risks=include_risks)
    title = subject(content)
    signature = f"{sender.full_name}" + (f", {sender.job_title}" if sender.job_title else "")

    sent, failed = [], []
    for email in emails:
        text, html = render(content, recipient_name=names.get(email), sender=signature)
        try:
            mailer.send_email(to=[email], subject=title, body=text, html=html, reply_to=sender.email)
            sent.append(email)
        except Exception as exc:  # noqa: BLE001 - keep going for the others
            logger.warning("Weekly summary for project %s to %s failed: %s", project.id, email, exc)
            failed.append({"email": email, "error": str(exc)[:300]})

    if sent:
        summary.sent_at = datetime.now(timezone.utc)
        summary.sent_by = sender.full_name
        summary.sent_to = sent
        db.commit()
        db.refresh(summary)

    return {"sent": sent, "failed": failed}
