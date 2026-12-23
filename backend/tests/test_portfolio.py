"""Portfolio dashboard: health of every active project."""

from datetime import date, timedelta

import pytest

from app.models.project import ProjectStatus
from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.models.user import ProjectMember, UserRole

TODAY = date.today()


def report(db, project, days_ago, issues=(), status=ReportStatus.APPROVED):
    r = DailyReport(project_id=project.id, report_date=TODAY - timedelta(days=days_ago), author_name="S",
                    status=status, content={"delays_and_issues": list(issues)})
    db.add(r)
    db.flush()
    return r


@pytest.fixture
def portfolio(db, make_project):
    # Healthy: halfway through the time, 50% done, reporting daily.
    good = make_project("GOOD")
    db.add(ProjectStage(project_id=good.id, name="S1", sequence=1, status="completed", completion_criteria=[]))
    db.add(ProjectStage(project_id=good.id, name="S2", sequence=2, status="in_progress", completion_criteria=["a"]))
    report(db, good, 0)
    report(db, good, 2, ["Cement not delivered"])

    # At risk: overdue stage, silent for 9 days, recurring rain, one report to approve.
    bad = make_project("BAD")
    db.add(ProjectStage(project_id=bad.id, name="Late", sequence=1, status="in_progress", completion_criteria=["x"],
                        planned_end_date=TODAY - timedelta(days=4)))
    report(db, bad, 9, ["Rain stopped work"], ReportStatus.SUBMITTED)
    report(db, bad, 12, ["Heavy rain"])

    # Watch: a materials delay recurring this week; no completion date.
    mid = make_project("MID", end_in_days=None)
    report(db, mid, 1, ["Cement delivery late"])
    report(db, mid, 3, ["Steel shortage"])

    # On hold without stages: no reporting or schedule penalty.
    make_project("HOLD", status=ProjectStatus.ON_HOLD)
    # Completed: not in the portfolio.
    make_project("DONE", status=ProjectStatus.COMPLETED)
    db.commit()
    return {"good": good, "bad": bad, "mid": mid}


def rows_by_code(data):
    return {row["code"]: row for row in data["projects"]}


def test_health_ratings_and_totals(client, make_user, portfolio):
    client.as_user(make_user(UserRole.ADMIN))
    data = client.get("/api/v1/portfolio").json()
    rows = rows_by_code(data)

    assert set(rows) == {"GOOD", "BAD", "MID", "HOLD"}
    assert data["projects"][0]["code"] == "BAD"  # worst first

    assert rows["BAD"]["health"] == "at_risk"
    assert rows["BAD"]["overdue_stages"] == 1 and rows["BAD"]["reports_awaiting_approval"] == 1
    assert "No report for 9 days" in rows["BAD"]["reasons"]

    assert rows["MID"]["health"] == "watch"
    assert rows["MID"]["active_recurring_delays"] == ["Materials & deliveries"]

    assert rows["GOOD"]["health"] == "on_track" and rows["GOOD"]["reasons"] == []
    assert rows["HOLD"]["health"] == "on_track" and rows["HOLD"]["behind_points"] is None

    totals = data["totals"]
    assert (totals["projects"], totals["at_risk"], totals["watch"], totals["on_track"]) == (4, 1, 1, 2)
    assert totals["reports_awaiting_approval"] == 1
    assert totals["not_reporting"] == 1  # BAD; HOLD is paused

    causes = data["delay_causes"]
    assert causes[0]["category"] == "materials" and causes[0]["projects"] == 2


def test_stalled_stage_needs_reviews(db, client, make_user, make_project):
    client.as_user(make_user(UserRole.ADMIN))
    project = make_project("REV")
    a = ProjectStage(project_id=project.id, name="A", sequence=1, status="in_progress", completion_criteria=["a"])
    b = ProjectStage(project_id=project.id, name="B", sequence=2, status="in_progress", completion_criteria=["b"])
    db.add_all([a, b])
    db.flush()
    r = report(db, project, 1)
    db.add(ReportStageAssessment(report_id=r.id, predicted_stage_id=a.id, confirmed_stage_id=a.id, status="confirmed"))
    db.commit()

    row = rows_by_code(client.get("/api/v1/portfolio").json())["REV"]
    assert row["stalled_stages"] == 1 and "1 stage with no recent work" in row["reasons"]


def test_supervisor_sees_only_their_projects(db, client, make_user, portfolio):
    supervisor = make_user(UserRole.SUPERVISOR)
    db.add(ProjectMember(project_id=portfolio["mid"].id, user_id=supervisor.id))
    db.commit()
    client.as_user(supervisor)
    assert list(rows_by_code(client.get("/api/v1/portfolio").json())) == ["MID"]


def test_employees_cannot_open_portfolio(client, make_user):
    client.as_user(make_user(UserRole.EMPLOYEE))
    assert client.get("/api/v1/portfolio").status_code == 403


def test_empty_portfolio(client, make_user):
    client.as_user(make_user(UserRole.ADMIN))
    data = client.get("/api/v1/portfolio").json()
    assert data["projects"] == [] and data["totals"]["projects"] == 0
