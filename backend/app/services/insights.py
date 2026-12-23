"""Construction intelligence (Phase 3): progress across days and weeks,
recurring delays, stage schedule health and AI weekly summaries.

Everything except the weekly summary is worked out from existing data on
each request, so it is always current and costs no AI calls.
"""

import json
import logging
import re
from collections import defaultdict
from datetime import date, timedelta

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.project import Project
from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.models.weekly_summary import WeeklySummary
from app.schemas.project import ProjectRead, stage_progress_percent
from app.services import ai

logger = logging.getLogger(__name__)

DEFAULT_WEEKS = 8
MIN_WEEKS = 2
MAX_WEEKS = 26

# An in-progress stage with no confirmed evidence for this long, while the
# site is still reporting, is flagged as stalled.
STALL_DAYS = 14

# Assessment review outcomes that count as confirmed evidence for a stage.
CONFIRMED = ("confirmed", "corrected")

# Delay categories, matched by word prefixes ("deliver" matches "delivery",
# "delivered"...). An issue goes to the category with the most matches;
# ties go to the earlier category. Unmatched issues are "Other".
ISSUE_CATEGORIES: list[tuple[str, str, tuple[str, ...]]] = [
    ("weather", "Weather", (
        "rain", "storm", "wind", "weather", "flood", "heat", "monsoon", "wet",
        "lightning", "drizzle", "downpour",
    )),
    ("materials", "Materials & deliveries", (
        "material", "deliver", "supply", "supplie", "shortage", "stock",
        "cement", "steel", "rebar", "concrete", "sand", "brick", "block",
        "timber", "tile", "aggregate", "vendor", "order",
    )),
    ("labour", "Labour & crews", (
        "labour", "labor", "worker", "crew", "manpower", "absent", "staff",
        "subcontract", "mason", "carpenter", "helper", "attendance",
    )),
    ("equipment", "Equipment", (
        "equipment", "machine", "crane", "excavator", "breakdown", "broke",
        "pump", "generator", "mixer", "vibrator", "scaffold", "repair",
        "jcb", "truck", "tool",
    )),
    ("approvals", "Drawings & approvals", (
        "drawing", "design", "approv", "permit", "rfi", "clarif",
        "inspect", "consultant", "architect", "engineer", "variation",
        "instruction",
    )),
    ("site", "Site access & utilities", (
        "access", "power", "electric", "outage", "utility", "utilities",
        "road", "neighbo", "traffic", "water supply", "police", "community",
    )),
    ("quality", "Quality & rework", (
        "rework", "defect", "crack", "redo", "quality", "leak", "misalign",
        "honeycomb", "level", "remov",
    )),
    ("payments", "Payments & contracts", (
        "payment", "paid", "invoice", "fund", "contract", "claim", "budget",
    )),
]
OTHER_CATEGORY = ("other", "Other")

_CATEGORY_PATTERNS = [
    (key, label, re.compile(r"\b(?:" + "|".join(re.escape(w) for w in words) + r")", re.I))
    for key, label, words in ISSUE_CATEGORIES
]

# Phrases that mean "nothing to report" rather than an actual issue.
_NO_ISSUE = re.compile(
    r"^\s*(none|nil|n/?a|no (major |significant )?(delays?|issues?)( reported| noted)?\.?)\s*$",
    re.I,
)


def week_start_of(day: date) -> date:
    """The Monday of the week containing `day`."""
    return day - timedelta(days=day.weekday())


def categorise_issue(text: str) -> tuple[str, str]:
    best: tuple[str, str] | None = None
    best_hits = 0

    for key, label, pattern in _CATEGORY_PATTERNS:
        hits = len(pattern.findall(text))
        if hits > best_hits:
            best, best_hits = (key, label), hits

    return best or OTHER_CATEGORY


def _content_list(report: DailyReport, key: str) -> list[str]:
    items = (report.content or {}).get(key) or []
    return [str(item).strip() for item in items if str(item).strip()]


def _issues(report: DailyReport) -> list[str]:
    return [item for item in _content_list(report, "delays_and_issues") if not _NO_ISSUE.match(item)]


def _load_reports(db: Session, project_id: int, start: date, end: date) -> list[DailyReport]:
    """Reports with content (generated or written) between start and end."""
    return list(
        db.scalars(
            select(DailyReport)
            .options(selectinload(DailyReport.stage_assessments))
            .where(
                DailyReport.project_id == project_id,
                DailyReport.report_date >= start,
                DailyReport.report_date <= end,
                DailyReport.content.is_not(None),
            )
            .order_by(DailyReport.report_date)
        ).all()
    )


def _confirmed_assessments(report: DailyReport) -> list[ReportStageAssessment]:
    return [
        a for a in report.stage_assessments
        if a.status in CONFIRMED and a.confirmed_stage_id is not None
    ]


# --- Insights ---------------------------------------------------------------


def _weekly_activity(
    reports: list[DailyReport],
    week_starts: list[date],
    summarised_weeks: set[date],
) -> list[dict]:
    buckets = {
        start: {
            "week_start": start,
            "week_end": start + timedelta(days=6),
            "report_days": 0,
            "approved_reports": 0,
            "work_items": 0,
            "issues": 0,
            "safety_observations": 0,
            "stage_updates": 0,
            "criteria_met": 0,
            "has_summary": start in summarised_weeks,
        }
        for start in week_starts
    }

    for report in reports:
        bucket = buckets.get(week_start_of(report.report_date))
        if bucket is None:
            continue

        confirmed = _confirmed_assessments(report)
        bucket["report_days"] += 1
        bucket["approved_reports"] += report.status == ReportStatus.APPROVED
        bucket["work_items"] += len(_content_list(report, "work_completed"))
        bucket["issues"] += len(_issues(report))
        bucket["safety_observations"] += len(_content_list(report, "safety_observations"))
        bucket["stage_updates"] += len(confirmed)
        # Criteria only carry over when the PM confirmed the predicted stage.
        bucket["criteria_met"] += sum(
            len(a.criteria_met or []) for a in confirmed if a.status == "confirmed"
        )

    return [buckets[start] for start in week_starts]


def _recurring_issues(reports: list[DailyReport], today: date) -> list[dict]:
    groups: dict[str, dict] = {}

    for report in reports:
        for text in _issues(report):
            key, label = categorise_issue(text)
            group = groups.setdefault(
                key,
                {
                    "category": key,
                    "label": label,
                    "occurrences": 0,
                    "days": set(),
                    "weeks": set(),
                    "examples": [],
                },
            )
            group["occurrences"] += 1
            group["days"].add(report.report_date)
            group["weeks"].add(week_start_of(report.report_date))
            group["examples"].append(
                {"report_id": report.id, "report_date": report.report_date, "text": text}
            )

    result = []
    for group in groups.values():
        days = sorted(group["days"])
        last_seen = days[-1]
        result.append(
            {
                "category": group["category"],
                "label": group["label"],
                "occurrences": group["occurrences"],
                "report_days": len(days),
                "weeks": len(group["weeks"]),
                "first_seen": days[0],
                "last_seen": last_seen,
                # Seen on more than one day: a pattern, not a one-off.
                "recurring": len(days) >= 2,
                # Still happening in the last 7 days.
                "active": (today - last_seen).days <= 7,
                "examples": sorted(
                    group["examples"], key=lambda e: e["report_date"], reverse=True
                )[:5],
            }
        )

    result.sort(key=lambda g: (not g["recurring"], -g["report_days"], -g["occurrences"]))
    return result


def _stage_health(
    stages: list[ProjectStage],
    reports: list[DailyReport],
    today: date,
) -> list[dict]:
    evidence: dict[int, list[date]] = defaultdict(list)
    for report in reports:
        for assessment in _confirmed_assessments(report):
            evidence[assessment.confirmed_stage_id].append(report.report_date)

    reported_recently = any((today - r.report_date).days < STALL_DAYS for r in reports)

    result = []
    for stage in sorted(stages, key=lambda s: s.sequence):
        dates = sorted(set(evidence.get(stage.id, [])))
        days_late = 0

        if stage.status == "completed":
            health = "completed"
        elif stage.planned_end_date and stage.planned_end_date < today:
            health = "overdue"
            days_late = (today - stage.planned_end_date).days
        elif stage.status == "planned" and stage.planned_start_date and stage.planned_start_date < today:
            health = "late_start"
            days_late = (today - stage.planned_start_date).days
        elif (
            stage.status == "in_progress"
            and reported_recently
            and (not dates or (today - dates[-1]).days >= STALL_DAYS)
        ):
            health = "stalled"
        elif stage.status == "in_progress":
            health = "on_track"
        elif not stage.planned_start_date and not stage.planned_end_date:
            health = "not_scheduled"
        else:
            health = "upcoming"

        result.append(
            {
                "id": stage.id,
                "name": stage.name,
                "sequence": stage.sequence,
                "status": stage.status,
                "planned_start_date": stage.planned_start_date,
                "planned_end_date": stage.planned_end_date,
                "progress_percent": stage_progress_percent(
                    stage.status, stage.completion_criteria or [], stage.criteria_met
                ),
                "health": health,
                "days_late": days_late,
                "evidence_days": len(dates),
                "first_evidence": dates[0] if dates else None,
                "last_evidence": dates[-1] if dates else None,
            }
        )

    return result


# --- Activity tracking ------------------------------------------------------

# Words that say nothing about which activity was done.
_STOPWORDS = frozenset(
    """a an and are as at be by for from if in into is it of on or per the to
    up was were with where needed required any all each other its out off
    then than this that these those has have had been being do done did
    some more most new over under via our their there today yesterday
    continued continue ongoing started start completed complete finished
    finish carried carry work works working""".split()
)
_WORD = re.compile(r"[a-z]+")


def _stems(text: str) -> set[str]:
    """Rough stems: lower-case words cut to 5 letters ("excavated" and
    "excavation" both become "excav"), without filler words."""
    return {
        word[:5]
        for word in _WORD.findall(text.lower())
        if len(word) > 2 and word not in _STOPWORDS
    }


def _matches(activity_stems: set[str], item_stems: set[str]) -> int:
    """Shared stems when a work item looks like the activity, else 0.

    Needs two shared stems (one for one-word activities), so a single
    common word such as "install" doesn't link unrelated work.
    """
    shared = len(activity_stems & item_stems)
    return shared if activity_stems and shared >= min(2, len(activity_stems)) else 0


def _activity_tracking(
    stages: list[ProjectStage],
    reports: list[DailyReport],
    today: date,
) -> dict:
    plan = [
        (stage, activity, _stems(activity))
        for stage in sorted(stages, key=lambda s: s.sequence)
        for activity in stage.activities or []
    ]

    confirmed_days: dict[tuple[int, str], set[date]] = defaultdict(set)
    mentioned_days: dict[tuple[int, str], set[date]] = defaultdict(set)
    examples: dict[tuple[int, str], list[dict]] = defaultdict(list)
    unmatched: list[dict] = []
    matched_items = 0

    for report in reports:
        confirmed = _confirmed_assessments(report)
        confirmed_stage_ids = {a.confirmed_stage_id for a in confirmed}

        # Reviewed AI tags: only when the PM confirmed the predicted stage,
        # because the activities belong to that stage.
        for assessment in confirmed:
            if assessment.status == "confirmed":
                for activity in assessment.activities_seen or []:
                    confirmed_days[(assessment.confirmed_stage_id, activity)].add(report.report_date)

        for item in _content_list(report, "work_completed"):
            item_stems = _stems(item)
            hits = [
                (stage, activity, score)
                for stage, activity, stems in plan
                if (score := _matches(stems, item_stems))
            ]
            if not hits:
                unmatched.append(
                    {"report_id": report.id, "report_date": report.report_date, "text": item}
                )
                continue

            matched_items += 1
            # The same words can fit activities of several stages (e.g.
            # concreting). Prefer stages confirmed for this report, then
            # stages in progress, then the closest match.
            for preferred in (
                [h for h in hits if h[0].id in confirmed_stage_ids],
                [h for h in hits if h[0].status == "in_progress"],
                hits,
            ):
                if preferred:
                    hits = preferred
                    break
            best = max(score for _, _, score in hits)
            for stage, activity, score in hits:
                if score == best:
                    key = (stage.id, activity)
                    mentioned_days[key].add(report.report_date)
                    examples[key].append(
                        {"report_id": report.id, "report_date": report.report_date, "text": item}
                    )

    result_stages = []
    for stage in sorted(stages, key=lambda s: s.sequence):
        activities = []
        for activity in stage.activities or []:
            key = (stage.id, activity)
            days = sorted(confirmed_days[key] | mentioned_days[key])
            if not days:
                state = "not_seen"
            elif (today - days[-1]).days <= 7:
                state = "active"
            else:
                state = "earlier"
            activities.append(
                {
                    "activity": activity,
                    "state": state,
                    "confirmed_days": len(confirmed_days[key]),
                    "mentioned_days": len(mentioned_days[key]),
                    "days": len(days),
                    "first_seen": days[0] if days else None,
                    "last_seen": days[-1] if days else None,
                    "examples": sorted(
                        examples[key], key=lambda e: e["report_date"], reverse=True
                    )[:3],
                }
            )
        result_stages.append(
            {
                "id": stage.id,
                "name": stage.name,
                "sequence": stage.sequence,
                "status": stage.status,
                "activities_total": len(activities),
                "activities_seen": sum(1 for a in activities if a["state"] != "not_seen"),
                "activities": activities,
            }
        )

    unmatched.sort(key=lambda e: e["report_date"], reverse=True)
    return {
        "stages": result_stages,
        "work_items": matched_items + len(unmatched),
        "matched_work_items": matched_items,
        "unmatched_work": unmatched[:20],
        "unmatched_count": len(unmatched),
    }


def _time_elapsed_percent(project: Project, today: date) -> int | None:
    end = project.expected_completion_date
    if not end or end <= project.start_date:
        return None
    total = (end - project.start_date).days
    elapsed = min(max((today - project.start_date).days, 0), total)
    return round(100 * elapsed / total)


def project_insights(
    db: Session,
    project: Project,
    weeks: int = DEFAULT_WEEKS,
    today: date | None = None,
) -> dict:
    today = today or date.today()
    weeks = min(max(weeks, MIN_WEEKS), MAX_WEEKS)

    current_week = week_start_of(today)
    week_starts = [current_week - timedelta(weeks=n) for n in range(weeks - 1, -1, -1)]
    window_start = week_starts[0]

    reports = _load_reports(db, project.id, window_start, today)
    summarised = set(
        db.scalars(
            select(WeeklySummary.week_start).where(
                WeeklySummary.project_id == project.id,
                WeeklySummary.week_start >= window_start,
            )
        ).all()
    )

    last_report_date = db.scalar(
        select(DailyReport.report_date)
        .where(DailyReport.project_id == project.id)
        .order_by(DailyReport.report_date.desc())
        .limit(1)
    )

    activity = _weekly_activity(reports, week_starts, summarised)
    issues = _recurring_issues(reports, today)
    stages = _stage_health(list(project.stages), reports, today)
    activities = _activity_tracking(list(project.stages), reports, today)

    return {
        "project_id": project.id,
        "today": today,
        "window_start": window_start,
        "weeks": weeks,
        "headline": {
            "progress_percent": ProjectRead.model_validate(project).progress_percent,
            "time_elapsed_percent": _time_elapsed_percent(project, today),
            "expected_completion_date": project.expected_completion_date,
            "report_days": len(reports),
            "days_since_last_report": (today - last_report_date).days if last_report_date else None,
            "recurring_issue_count": sum(1 for g in issues if g["recurring"]),
            "active_recurring_issue_count": sum(1 for g in issues if g["recurring"] and g["active"]),
            "overdue_stage_count": sum(1 for s in stages if s["health"] == "overdue"),
            "late_start_count": sum(1 for s in stages if s["health"] == "late_start"),
            "stalled_stage_count": sum(1 for s in stages if s["health"] == "stalled"),
        },
        "weekly_activity": activity,
        "issues": issues,
        "stages": stages,
        "activities": activities,
    }


# --- AI weekly summary ------------------------------------------------------

WEEKLY_SUMMARY_PROMPT = """You are a construction project manager's assistant.

Write a weekly progress summary of one construction project from the daily
site reports of that week. Return JSON with exactly these keys:

summary (string, 2-4 sentences: overall progress this week),
progress (list of short strings: work completed and stage progress),
issues (list of short strings: delays and problems, saying when one repeated
  on several days),
risks (list of short strings: what could delay the schedule if not handled),
next_week_focus (list of short strings: priorities for next week).

Use only facts from the reports and the stage data supplied. Never invent
quantities, names, dates or percentages. Use an empty list when nothing is
known. Return no markdown."""


class WeeklySummaryContent(BaseModel):
    summary: str = ""
    progress: list[str] = Field(default_factory=list)
    issues: list[str] = Field(default_factory=list)
    risks: list[str] = Field(default_factory=list)
    next_week_focus: list[str] = Field(default_factory=list)


class NoReportsError(Exception):
    pass


def _report_block(report: DailyReport, stage_names: dict[int, str]) -> str:
    content = report.content or {}
    lines = [f"## {report.report_date:%A %d %b %Y} (status: {report.status.value})"]
    if report.weather:
        lines.append(f"Weather: {report.weather}")
    if content.get("summary"):
        lines.append(f"Summary: {content['summary']}")

    for key, title in (
        ("work_completed", "Work completed"),
        ("workforce", "Workforce"),
        ("materials", "Materials"),
        ("equipment", "Equipment"),
        ("delays_and_issues", "Delays and issues"),
        ("safety_observations", "Safety"),
        ("next_steps", "Next steps"),
    ):
        items = _content_list(report, key)
        if items:
            lines.append(f"{title}: " + "; ".join(items))

    for assessment in _confirmed_assessments(report):
        name = stage_names.get(assessment.confirmed_stage_id, "unknown stage")
        confirmed = assessment.status == "confirmed"
        met = assessment.criteria_met if confirmed else []
        activities = assessment.activities_seen if confirmed else []
        lines.append(
            f"Confirmed stage work: {name}"
            + (f" (activities: {'; '.join(activities)})" if activities else "")
            + (f" (criteria met: {'; '.join(met)})" if met else "")
        )

    return "\n".join(lines)


def generate_weekly_summary(
    db: Session,
    project: Project,
    week_start: date,
    generated_by: str,
) -> WeeklySummary:
    week_start = week_start_of(week_start)
    week_end = week_start + timedelta(days=6)
    reports = _load_reports(db, project.id, week_start, week_end)

    if not reports:
        raise NoReportsError("There are no daily reports with content in this week.")

    stage_names = {stage.id: stage.name for stage in project.stages}
    stage_lines = [
        f"- {s['name']}: status {s['status']}, {s['progress_percent']}% of completion "
        f"criteria met, schedule: {s['health'].replace('_', ' ')}"
        + (f" ({s['days_late']} days)" if s["days_late"] else "")
        for s in _stage_health(list(project.stages), reports, min(week_end, date.today()))
    ]

    text = (
        f"Project: {project.name} ({project.code}), {project.location}\n"
        f"Week: {week_start:%d %b %Y} to {week_end:%d %b %Y}\n"
        f"Daily reports this week: {len(reports)}\n\n"
        f"Stage plan:\n" + ("\n".join(stage_lines) or "(no stages)") + "\n\n"
        "Daily reports:\n\n"
        + "\n\n".join(_report_block(r, stage_names) for r in reports)
    )

    completion = ai._chat(
        ai._client(),
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": WEEKLY_SUMMARY_PROMPT},
            {"role": "user", "content": text},
        ],
    )

    try:
        content = WeeklySummaryContent.model_validate(
            json.loads(completion.choices[0].message.content or "{}")
        )
    except (json.JSONDecodeError, ValidationError):
        logger.exception("AI returned an invalid weekly summary for project %s", project.id)
        raise

    summary = db.scalar(
        select(WeeklySummary).where(
            WeeklySummary.project_id == project.id,
            WeeklySummary.week_start == week_start,
        )
    )
    if summary is None:
        summary = WeeklySummary(project_id=project.id, week_start=week_start)
        db.add(summary)

    summary.content = content.model_dump()
    summary.report_count = len(reports)
    summary.generated_by = generated_by
    db.commit()
    db.refresh(summary)
    return summary
