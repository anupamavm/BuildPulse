"""Daily report workflow: create, edit, upload, submit, return, approve,
and who may do what."""

from datetime import date

import pytest

from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.report_stage_assessment import ReportStageAssessment
from app.models.user import ProjectMember, UserRole
from app.services import storage

CONTENT = {
    "summary": "Columns cast on grid A.",
    "work_completed": ["Columns cast"],
    "workforce": ["12 workers"],
    "equipment": [],
    "materials": [],
    "delays_and_issues": [],
    "safety_observations": [],
    "next_steps": ["Strip formwork"],
}


@pytest.fixture
def bucket(monkeypatch):
    """In-memory object storage."""
    objects: dict[str, bytes] = {}
    monkeypatch.setattr(storage, "upload", lambda object_key, data, content_type=None: objects.__setitem__(object_key, data))
    monkeypatch.setattr(storage, "download", lambda object_key: objects[object_key])
    monkeypatch.setattr(storage, "delete", lambda object_key: objects.pop(object_key, None))
    return objects


@pytest.fixture
def team(db, make_user, make_project):
    project = make_project("RP-1")
    supervisor = make_user(UserRole.SUPERVISOR, full_name="Sam Sup")
    db.add(ProjectMember(project_id=project.id, user_id=supervisor.id))
    db.commit()
    return {
        "project": project,
        "admin": make_user(UserRole.ADMIN, full_name="Ann Admin"),
        "supervisor": supervisor,
        "outsider": make_user(UserRole.SUPERVISOR),
        "employee": make_user(UserRole.EMPLOYEE),
    }


def new_report(client, team, day="2026-12-01"):
    client.as_user(team["supervisor"])
    response = client.post(f"/api/v1/projects/{team['project'].id}/reports",
                           json={"report_date": day, "notes": "Poured columns"})
    assert response.status_code == 201, response.text
    return response.json()


def written(client, team):
    report = new_report(client, team)
    client.as_user(team["supervisor"])
    assert client.patch(f"/api/v1/reports/{report['id']}", json={"content": CONTENT}).status_code == 200
    return report


def submitted(client, team):
    report = written(client, team)
    assert client.post(f"/api/v1/reports/{report['id']}/submit", json={}).status_code == 200
    return report


# --- Workflow ----------------------------------------------------------------


def test_create_and_duplicate_date(client, team):
    report = new_report(client, team)
    assert report["status"] == "draft" and report["author_name"] == "Sam Sup"
    again = client.post(f"/api/v1/projects/{team['project'].id}/reports", json={"report_date": "2026-12-01"})
    assert again.status_code == 409


def test_full_workflow_submit_return_approve(client, team):
    report = new_report(client, team)
    url = f"/api/v1/reports/{report['id']}"

    # Nothing to submit yet.
    assert client.post(url + "/submit", json={}).status_code == 422

    edited = client.patch(url, json={"content": CONTENT}).json()
    assert edited["status"] == "generated"
    assert client.post(url + "/submit", json={}).json()["status"] == "submitted"

    # Waiting for approval: the supervisor can't change it.
    assert client.patch(url, json={"notes": "late change"}).status_code == 409

    client.as_user(team["admin"])
    returned = client.post(url + "/return", json={"comment": "Add the crew size"}).json()
    assert returned["status"] == "returned" and "Add the crew size" in returned["review_comment"]

    client.as_user(team["supervisor"])
    # Editing keeps "returned" so the comment stays visible.
    assert client.patch(url, json={"content": CONTENT}).json()["status"] == "returned"
    assert client.post(url + "/submit", json={}).status_code == 200

    client.as_user(team["admin"])
    approved = client.post(url + "/approve", json={}).json()
    assert approved["status"] == "approved" and approved["approved_by"] == "Ann Admin"

    # Approved reports are locked, even for admins.
    assert client.patch(url, json={"notes": "x"}).status_code == 409
    assert client.post(url + "/return", json={"comment": "too late"}).status_code == 409


def test_review_needs_a_submitted_report(client, team):
    report = written(client, team)
    client.as_user(team["admin"])
    assert client.post(f"/api/v1/reports/{report['id']}/approve", json={}).status_code == 409


def test_pending_stage_suggestions_block_approval(db, client, team):
    report = submitted(client, team)
    stage = ProjectStage(project_id=team["project"].id, name="Frame", sequence=1, status="planned",
                         completion_criteria=["Columns cast"])
    db.add(stage)
    db.flush()
    db.add(ReportStageAssessment(report_id=report["id"], predicted_stage_id=stage.id, status="pending",
                                 confidence_score=0.8, criteria_met=["Columns cast"],
                                 suggested_status="completed"))
    db.commit()

    client.as_user(team["admin"])
    url = f"/api/v1/reports/{report['id']}"
    blocked = client.post(url + "/approve", json={})
    assert blocked.status_code == 422 and "pending stage" in blocked.json()["detail"]

    assessment_id = client.get(url).json()["stage_assessments"][0]["id"]
    review = client.post(f"{url}/stage-assessments/{assessment_id}/review", json={"action": "confirm"})
    assert review.status_code == 200, review.text
    db.expire_all()
    stage = db.get(ProjectStage, stage.id)
    assert stage.criteria_met == ["Columns cast"] and stage.status == "completed"

    assert client.post(url + "/approve", json={}).status_code == 200


# --- Permissions -------------------------------------------------------------


def test_supervisor_cannot_review(client, team):
    report = submitted(client, team)
    client.as_user(team["supervisor"])
    assert client.post(f"/api/v1/reports/{report['id']}/approve", json={}).status_code == 403
    assert client.post(f"/api/v1/reports/{report['id']}/return", json={"comment": "self"}).status_code == 403


def test_people_outside_the_project(client, team):
    report = written(client, team)
    url = f"/api/v1/reports/{report['id']}"

    client.as_user(team["employee"])
    assert client.get(url).status_code == 403
    assert client.get(f"/api/v1/projects/{team['project'].id}/reports").status_code == 403

    # A supervisor on another project gets "not found", so IDs can't be probed.
    client.as_user(team["outsider"])
    assert client.get(url).status_code == 404
    assert client.patch(url, json={"notes": "x"}).status_code == 404
    assert client.post(f"/api/v1/projects/{team['project'].id}/reports",
                       json={"report_date": "2026-12-09"}).status_code == 404


# --- Media ---------------------------------------------------------------------


def upload(client, report_id, name="site.jpg", data=b"\xff\xd8 fake jpeg", content_type="image/jpeg"):
    return client.post(f"/api/v1/reports/{report_id}/media", files={"file": (name, data, content_type)})


def test_upload_download_delete(client, team, bucket):
    report = new_report(client, team)
    response = upload(client, report["id"])
    assert response.status_code == 201, response.text
    media = response.json()
    assert media["kind"] == "photo" and media["size_bytes"] == len(b"\xff\xd8 fake jpeg")

    url = f"/api/v1/reports/{report['id']}/media/{media['id']}"
    file = client.get(url + "/file")
    assert file.status_code == 200 and file.content == b"\xff\xd8 fake jpeg"
    assert file.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in file.headers["content-security-policy"]

    assert client.delete(url).status_code == 204
    assert bucket == {}


@pytest.mark.parametrize(
    ("name", "data", "content_type", "status"),
    [
        ("page.html", b"<script>alert(1)</script>", "text/html", 415),
        ("drawing.svg", b"<svg/>", "image/svg+xml", 415),
        ("empty.jpg", b"", "image/jpeg", 422),
    ],
)
def test_upload_rejects(client, team, bucket, name, data, content_type, status):
    report = new_report(client, team)
    assert upload(client, report["id"], name, data, content_type).status_code == status
    assert bucket == {}


def test_media_of_another_report_is_not_found(client, team, bucket):
    first = new_report(client, team, "2026-12-01")
    second = new_report(client, team, "2026-12-02")
    media = upload(client, first["id"]).json()
    assert client.get(f"/api/v1/reports/{second['id']}/media/{media['id']}/file").status_code == 404
    assert client.delete(f"/api/v1/reports/{second['id']}/media/{media['id']}").status_code == 404


def test_non_latin_file_names_download(client, team, bucket):
    report = new_report(client, team)
    media = upload(client, report["id"], name="අඩිතාලම 📷.jpg").json()
    response = client.get(f"/api/v1/reports/{report['id']}/media/{media['id']}/file")
    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    assert disposition.startswith("inline;") and "filename*=UTF-8''" in disposition


def test_no_uploads_after_approval(client, team, bucket):
    report = submitted(client, team)
    client.as_user(team["admin"])
    client.post(f"/api/v1/reports/{report['id']}/approve", json={})
    client.as_user(team["supervisor"])
    assert upload(client, report["id"]).status_code == 409


# --- Files elsewhere -------------------------------------------------------------


def test_pdf_download_with_non_latin_project_code(db, client, team):
    team["project"].code = "ගාල්ල-01"
    db.commit()
    report = written(client, team)
    response = client.get(f"/api/v1/reports/{report['id']}/pdf")
    assert response.status_code == 200, response.text
    assert response.content.startswith(b"%PDF")
    assert response.headers["content-disposition"].startswith("attachment;")


def test_baseline_photo_with_non_latin_name(client, team, bucket):
    client.as_user(team["admin"])
    project_id = team["project"].id
    response = client.post(f"/api/v1/projects/{project_id}/baseline-photos",
                           files={"file": ("ස්ථානය.png", b"\x89PNG fake", "image/png")})
    assert response.status_code in (200, 201), response.text
    photo_id = client.get(f"/api/v1/projects/{project_id}/baseline-photos").json()[0]["id"]
    file = client.get(f"/api/v1/projects/{project_id}/baseline-photos/{photo_id}/file")
    assert file.status_code == 200 and file.content == b"\x89PNG fake"
    assert file.headers["x-content-type-options"] == "nosniff"
