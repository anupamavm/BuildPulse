"""Weekly summary email to clients: edit, preview, send, reminder."""

from datetime import date, timedelta

import pytest

from app.models.project_stage import ProjectStage
from app.models.report import DailyReport, ReportStatus
from app.models.user import Client, ProjectMember, UserRole
from app.models.weekly_summary import WeeklySummary
from app.services import notifications

TODAY = date.today()
LAST_WEEK = TODAY - timedelta(days=TODAY.weekday() + 7)


@pytest.fixture
def setup(db, make_user, make_project):
    admin = make_user(UserRole.ADMIN, email="pm@builder.example.com", full_name="Pat Manager",
                      job_title="Project Manager")
    supervisor = make_user(UserRole.SUPERVISOR, full_name="Sam Sup")
    acme = Client(name="Acme Holdings", contact_person="Chris Client", email="Chris@Acme.example.com")
    db.add(acme)
    db.flush()
    project = make_project("ACME-1", name="Acme HQ", client_name="Acme Holdings", client_id=acme.id)
    db.add(ProjectStage(project_id=project.id, name="Frame", sequence=1, status="in_progress",
                        completion_criteria=["a", "b"], criteria_met=["a"]))
    db.add(ProjectStage(project_id=project.id, name="Roof", sequence=2, status="planned", completion_criteria=[]))
    db.add(ProjectMember(project_id=project.id, user_id=supervisor.id))
    db.add(DailyReport(project_id=project.id, report_date=LAST_WEEK + timedelta(days=1), author_name="S",
                       status=ReportStatus.APPROVED, content={"work_completed": ["Columns cast"]}))
    summary = WeeklySummary(
        project_id=project.id, week_start=LAST_WEEK, report_count=1, generated_by="AI",
        content={"summary": "Columns <b>cast</b>.", "progress": ["Columns cast"], "issues": ["Rain on Tuesday"],
                 "risks": ["Steel price rise"], "next_week_focus": ["Start beams"]},
    )
    db.add(summary)
    db.commit()
    return {
        "admin": admin,
        "supervisor": supervisor,
        "project": project,
        "url": f"/api/v1/projects/{project.id}/weekly-summaries/{summary.id}",
    }


def reminders(db, user):
    return [i for i in notifications.collect(db, user.role, None, TODAY) if i["kind"] == "client_update"]


def test_supervisor_can_edit_but_not_send(client, setup, outbox):
    client.as_user(setup["supervisor"])
    response = client.put(setup["url"], json={
        "summary": "  Edited.  ", "progress": ["Columns cast", "   ", "Slab formwork"],
        "issues": [], "risks": [], "next_week_focus": ["Start beams"],
    })
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["edited_by"] == "Sam Sup"
    assert body["content"]["summary"] == "Edited."
    assert body["content"]["progress"] == ["Columns cast", "Slab formwork"]

    assert client.get(setup["url"] + "/email").status_code == 403
    assert client.post(setup["url"] + "/send", json={"recipients": ["a@example.com"]}).status_code == 403
    assert outbox == []


def test_preview(client, setup, outbox):
    client.as_user(setup["admin"])
    preview = client.get(setup["url"] + "/email").json()

    assert preview["default_recipients"] == [{"name": "Chris Client", "email": "chris@acme.example.com"}]
    assert preview["reply_to"] == "pm@builder.example.com"
    assert preview["subject"].startswith("Acme HQ: weekly progress")
    html = preview["html"]
    assert "Hello Chris Client" in html and "Frame" in html and "Roof" in html
    assert "25%" in html  # Frame 50%, Roof 0%
    # Risks are internal unless asked for; issues are in by default.
    assert "Steel price rise" not in html and "Rain on Tuesday" in html
    # Summary text can't inject markup.
    assert "&lt;b&gt;cast&lt;/b&gt;" in html and "<b>cast</b>" not in html

    assert "Steel price rise" in client.get(setup["url"] + "/email?include_risks=true").json()["html"]
    assert "Rain on Tuesday" not in client.get(setup["url"] + "/email?include_issues=false").json()["html"]


def test_send(db, client, setup, outbox):
    client.as_user(setup["admin"])
    assert len(reminders(db, setup["admin"])) == 1
    assert reminders(db, setup["supervisor"]) == []

    response = client.post(setup["url"] + "/send", json={
        "recipients": ["chris@acme.example.com", "CHRIS@acme.example.com", "owner@acme.example.com"],
    })
    assert response.status_code == 200, response.text
    body = response.json()

    # Duplicates collapse; each recipient gets their own copy.
    assert body["sent"] == ["chris@acme.example.com", "owner@acme.example.com"] and body["failed"] == []
    assert [mail["to"] for mail in outbox] == [["chris@acme.example.com"], ["owner@acme.example.com"]]
    assert all(mail["reply_to"] == "pm@builder.example.com" for mail in outbox)
    assert "Pat Manager, Project Manager" in outbox[0]["body"]
    assert "Hello Chris Client" in outbox[0]["body"] and "Hello," in outbox[1]["body"]
    assert "Steel price rise" not in outbox[0]["body"]

    assert body["summary"]["sent_by"] == "Pat Manager"
    assert body["summary"]["sent_to"] == body["sent"]
    db.expire_all()
    assert reminders(db, setup["admin"]) == []


@pytest.mark.parametrize("recipients", [[], ["not-an-email"], [f"p{i}@example.com" for i in range(11)]])
def test_send_rejects_bad_recipients(client, setup, outbox, recipients):
    client.as_user(setup["admin"])
    assert client.post(setup["url"] + "/send", json={"recipients": recipients}).status_code == 422
    assert outbox == []


def test_send_without_email_setup(client, setup, monkeypatch):
    from app.services import mailer

    monkeypatch.setattr(mailer, "is_configured", lambda: False)
    client.as_user(setup["admin"])
    response = client.post(setup["url"] + "/send", json={"recipients": ["a@example.com"]})
    assert response.status_code == 503


def test_partial_failure_is_reported(client, setup, monkeypatch):
    from app.services import mailer

    def flaky(**kwargs):
        if kwargs["to"] == ["bad@example.com"]:
            raise OSError("mailbox unavailable")
        return "<id@example.com>"

    monkeypatch.setattr(mailer, "is_configured", lambda: True)
    monkeypatch.setattr(mailer, "send_email", flaky)
    client.as_user(setup["admin"])
    body = client.post(setup["url"] + "/send", json={"recipients": ["good@example.com", "bad@example.com"]}).json()
    assert body["sent"] == ["good@example.com"]
    assert body["failed"][0]["email"] == "bad@example.com"


def test_summary_of_another_project_is_not_found(client, setup, make_project, outbox):
    other = make_project("OTHER")
    client.as_user(setup["admin"])
    summary_id = setup["url"].rsplit("/", 1)[1]
    url = f"/api/v1/projects/{other.id}/weekly-summaries/{summary_id}/send"
    assert client.post(url, json={"recipients": ["a@example.com"]}).status_code == 404
    assert outbox == []
