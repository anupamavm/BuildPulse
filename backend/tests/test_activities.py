"""Tracking reported work against each stage's planned activities."""

from datetime import date, timedelta

from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.models.user import UserRole
from app.services import ai

TODAY = date.today()


def test_activity_tracking(db, client, make_user, make_project):
    client.as_user(make_user(UserRole.ADMIN))
    project = make_project("HB-1", start_days_ago=30)
    excavation = ProjectStage(
        project_id=project.id, name="Excavation", sequence=1, status="in_progress", completion_criteria=[],
        activities=["Strip topsoil", "Excavate foundation trenches or pads", "Remove or stockpile spoil",
                    "Compact formation"],
    )
    foundations = ProjectStage(project_id=project.id, name="Foundations", sequence=2, status="planned",
                               completion_criteria=[],
                               activities=["Fix reinforcement for footings", "Pour concrete footings"])
    slab = ProjectStage(project_id=project.id, name="Slab", sequence=3, status="planned", completion_criteria=[],
                        activities=["Pour concrete slab"])
    db.add_all([excavation, foundations, slab])
    db.flush()

    def report(days_ago, work):
        r = DailyReport(project_id=project.id, report_date=TODAY - timedelta(days=days_ago), author_name="S",
                        status=ReportStatus.APPROVED, content={"work_completed": work})
        db.add(r)
        db.flush()
        return r

    first = report(20, ["Topsoil stripped across the plot", "Delivered site toilets"])
    report(10, ["Excavated trenches for the foundations on grid A", "Spoil stockpiled at the rear"])
    latest = report(2, ["Concrete poured for footings F1-F4"])
    db.add(ReportStageAssessment(report_id=latest.id, predicted_stage_id=foundations.id,
                                 confirmed_stage_id=foundations.id, status="confirmed",
                                 activities_seen=["Pour concrete footings"]))
    # A rejected suggestion's activities don't count.
    db.add(ReportStageAssessment(report_id=first.id, predicted_stage_id=slab.id, confirmed_stage_id=None,
                                 status="rejected", activities_seen=["Pour concrete slab"]))
    db.commit()

    data = client.get(f"/api/v1/projects/{project.id}/insights?weeks=8").json()["activities"]
    by = {(s["name"], a["activity"]): a for s in data["stages"] for a in s["activities"]}

    assert by[("Excavation", "Strip topsoil")]["state"] == "earlier"
    assert by[("Excavation", "Excavate foundation trenches or pads")]["mentioned_days"] == 1
    assert by[("Excavation", "Remove or stockpile spoil")]["mentioned_days"] == 1
    assert by[("Excavation", "Compact formation")]["state"] == "not_seen"

    # "Concrete poured for footings" fits Foundations and Slab; the stage
    # confirmed for that report wins.
    footings = by[("Foundations", "Pour concrete footings")]
    assert footings["state"] == "active" and footings["confirmed_days"] == 1
    assert by[("Slab", "Pour concrete slab")]["days"] == 0

    excavation_row = next(s for s in data["stages"] if s["name"] == "Excavation")
    assert (excavation_row["activities_seen"], excavation_row["activities_total"]) == (3, 4)

    assert [w["text"] for w in data["unmatched_work"]] == ["Delivered site toilets"]
    assert (data["work_items"], data["matched_work_items"]) == (5, 4)


def test_ai_activities_are_limited_to_the_plan():
    stage = {"activities": ["Strip topsoil", "Compact formation"], "completion_criteria": []}
    assert ai._normalise_activities(["strip topsoil ", "Invented", "Strip topsoil"], stage) == ["Strip topsoil"]
    assert ai._normalise_activities("not a list", stage) == []

    assessments = ai._normalise_assessments(
        [{"stage_id": 1, "confidence_score": 0.9, "activities_seen": ["COMPACT FORMATION"]}],
        {1}, set(), {1: stage},
    )
    assert assessments[0]["activities_seen"] == ["Compact formation"]
