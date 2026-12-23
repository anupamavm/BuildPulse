"""Progress & trends: weekly activity, delays by cause, stage schedule health,
and AI weekly summaries."""

from datetime import date, timedelta

import pytest

from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.models.user import UserRole
from app.services import insights

TODAY = date.today()


def add_report(db, project, days_ago, *, issues=(), work=(), status=ReportStatus.APPROVED, content=True):
    report = DailyReport(
        project_id=project.id,
        report_date=TODAY - timedelta(days=days_ago),
        author_name="Sam",
        status=status,
        content=(
            {"summary": "x", "work_completed": list(work), "delays_and_issues": list(issues),
             "safety_observations": ["Helmets worn"]}
            if content else None
        ),
    )
    db.add(report)
    db.flush()
    return report


@pytest.fixture
def site(db, make_project):
    """A project with an overdue stage, a late-starting stage and an unscheduled one."""
    project = make_project("TA-1")
    foundation = ProjectStage(
        project_id=project.id, name="Foundation", sequence=1, status="in_progress",
        completion_criteria=["Footings poured", "Backfill done"], criteria_met=["Footings poured"],
        planned_start_date=TODAY - timedelta(days=50), planned_end_date=TODAY - timedelta(days=5),
    )
    columns = ProjectStage(
        project_id=project.id, name="Columns", sequence=2, status="planned", completion_criteria=["Cast"],
        planned_start_date=TODAY - timedelta(days=3), planned_end_date=TODAY + timedelta(days=20),
    )
    roof = ProjectStage(project_id=project.id, name="Roof", sequence=3, status="planned", completion_criteria=[])
    db.add_all([foundation, columns, roof])
    db.flush()

    issues = [["Rain stopped concreting for 3 hours"], ["Cement delivery late by a day"], ["None"],
              ["Heavy rain flooded the excavation"], ["Excavator breakdown"], [], ["Rain again in the afternoon"]]
    for i, day_issues in enumerate(issues):
        report = add_report(db, project, i * 3, issues=day_issues, work=["Work A", "Work B"],
                            status=ReportStatus.APPROVED if i % 2 else ReportStatus.GENERATED)
        if i in (1, 4):
            db.add(ReportStageAssessment(report_id=report.id, predicted_stage_id=foundation.id,
                                         confirmed_stage_id=foundation.id, status="confirmed",
                                         criteria_met=["Footings poured"]))
    # A draft without content is ignored.
    add_report(db, project, 1, status=ReportStatus.DRAFT, content=False)
    db.commit()
    return project


@pytest.mark.parametrize(
    ("text", "category"),
    [
        ("Heavy rain flooded the excavation", "weather"),
        ("Steel rebar shortage", "materials"),
        ("Waiting for structural drawing approval", "approvals"),
        ("Two masons absent", "labour"),
        ("Power outage on site", "site"),
        ("Excavator breakdown", "equipment"),
        ("Something odd happened", "other"),
    ],
)
def test_issue_categories(text, category):
    assert insights.categorise_issue(text)[0] == category


def test_week_start_is_monday():
    monday = insights.week_start_of(TODAY)
    assert monday.weekday() == 0 and 0 <= (TODAY - monday).days < 7


def test_insights_overview(client, make_user, site):
    client.as_user(make_user(UserRole.ADMIN))
    response = client.get(f"/api/v1/projects/{site.id}/insights?weeks=4")
    assert response.status_code == 200, response.text
    data = response.json()

    headline = data["headline"]
    assert headline["report_days"] == 7  # the draft without content is left out
    assert headline["days_since_last_report"] == 0
    assert headline["time_elapsed_percent"] == 50
    assert headline["overdue_stage_count"] == 1 and headline["late_start_count"] == 1

    assert len(data["weekly_activity"]) == 4
    assert sum(w["report_days"] for w in data["weekly_activity"]) == 7
    # "None" is not an issue: 5 real ones.
    assert sum(w["issues"] for w in data["weekly_activity"]) == 5
    assert sum(w["criteria_met"] for w in data["weekly_activity"]) == 2

    weather = data["issues"][0]
    assert weather["category"] == "weather" and weather["recurring"] and weather["active"]
    assert weather["report_days"] == 3
    assert not next(g for g in data["issues"] if g["category"] == "equipment")["recurring"]

    health = {s["name"]: (s["health"], s["days_late"]) for s in data["stages"]}
    assert health == {"Foundation": ("overdue", 5), "Columns": ("late_start", 3), "Roof": ("not_scheduled", 0)}


def test_stalled_only_when_reviews_are_in_use(db, client, make_user, make_project):
    client.as_user(make_user(UserRole.ADMIN))
    project = make_project("ST-1")
    a = ProjectStage(project_id=project.id, name="A", sequence=1, status="in_progress", completion_criteria=["a"])
    b = ProjectStage(project_id=project.id, name="B", sequence=2, status="in_progress", completion_criteria=["b"])
    db.add_all([a, b])
    db.flush()
    report = add_report(db, project, 1)
    db.commit()

    def stalled():
        stages = client.get(f"/api/v1/projects/{project.id}/insights").json()["stages"]
        return sorted(s["name"] for s in stages if s["health"] == "stalled")

    # No reviews at all: no evidence either way, nothing is stalled.
    assert stalled() == []

    db.add(ReportStageAssessment(report_id=report.id, predicted_stage_id=a.id, confirmed_stage_id=a.id,
                                 status="confirmed"))
    db.commit()
    assert stalled() == ["B"]


def test_insights_permissions(client, make_user, site):
    client.as_user(make_user(UserRole.EMPLOYEE))
    assert client.get(f"/api/v1/projects/{site.id}/insights").status_code == 403

    # A supervisor who isn't on the project can't see it.
    client.as_user(make_user(UserRole.SUPERVISOR))
    assert client.get(f"/api/v1/projects/{site.id}/insights").status_code == 404

    client.as_user(make_user(UserRole.ADMIN))
    assert client.get("/api/v1/projects/99999/insights").status_code == 404


def test_weekly_summary_generate_and_rewrite(client, make_user, site, fake_ai):
    client.as_user(make_user(UserRole.ADMIN, full_name="Ann Admin"))
    fake_ai.answer.update(summary="Good week.", progress=["Footings"], issues=["Rain on 2 days"],
                          risks=[], next_week_focus=["Backfill"])
    url = f"/api/v1/projects/{site.id}/weekly-summaries"

    response = client.post(url, json={"week_start": str(TODAY)})
    assert response.status_code == 200, response.text
    summary = response.json()
    assert summary["week_start"] == str(insights.week_start_of(TODAY))
    assert summary["content"]["summary"] == "Good week." and summary["generated_by"] == "Ann Admin"
    assert "Project: Project TA-1" in fake_ai.calls[0]["messages"][1]["content"]

    # Rewriting updates the same week instead of adding another.
    fake_ai.answer["summary"] = "Better week."
    assert client.post(url, json={"week_start": str(TODAY)}).status_code == 200
    summaries = client.get(url).json()
    assert len(summaries) == 1 and summaries[0]["content"]["summary"] == "Better week."

    week = client.get(f"/api/v1/projects/{site.id}/insights").json()["weekly_activity"][-1]
    assert week["has_summary"] is True


def test_weekly_summary_needs_reports_and_a_started_week(client, make_user, site, fake_ai):
    client.as_user(make_user(UserRole.ADMIN))
    url = f"/api/v1/projects/{site.id}/weekly-summaries"
    assert client.post(url, json={"week_start": str(TODAY - timedelta(weeks=20))}).status_code == 422
    assert client.post(url, json={"week_start": str(TODAY + timedelta(days=8))}).status_code == 422
    assert fake_ai.calls == []
