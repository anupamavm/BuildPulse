"""Video processing runs on the worker and recovers when a run is lost."""

from datetime import datetime, timedelta, timezone

import pytest

from app import tasks
from app.models.report import MediaFile
from app.models.user import ProjectMember, UserRole
from app.services import video


@pytest.fixture
def queued(monkeypatch):
    """Capture videos handed to the worker instead of running them."""
    ids: list[int] = []
    monkeypatch.setattr(tasks.process_video_task, "delay", lambda media_id: ids.append(media_id))
    return ids


@pytest.fixture
def report(db, client, make_user, make_project, bucket):
    project = make_project("VID-1")
    supervisor = make_user(UserRole.SUPERVISOR)
    db.add(ProjectMember(project_id=project.id, user_id=supervisor.id))
    db.commit()
    client.as_user(supervisor)
    response = client.post(f"/api/v1/projects/{project.id}/reports",
                           json={"report_date": "2026-12-01", "notes": "Slab poured"})
    return response.json()


def upload(client, report):
    response = client.post(f"/api/v1/reports/{report['id']}/media",
                           files={"file": ("site.mp4", b"not really a video", "video/mp4")})
    assert response.status_code == 201, response.text
    return response.json()


def age(db, media_id, minutes):
    media = db.get(MediaFile, media_id)
    media.processing_started_at = datetime.now(timezone.utc) - timedelta(minutes=minutes)
    db.commit()


def test_upload_hands_the_video_to_the_worker(client, report, queued):
    media = upload(client, report)
    assert media["processing_status"] == "pending"
    assert queued == [media["id"]]


def test_queue_down_marks_the_video_failed_so_it_can_be_retried(client, report, monkeypatch):
    def broken(media_id):
        raise ConnectionError("redis is down")

    monkeypatch.setattr(tasks.process_video_task, "delay", broken)
    media = upload(client, report)
    assert media["processing_status"] == "failed"
    assert media["processing_error"] == video.NOT_STARTED


def test_a_video_in_progress_blocks_generating_and_retrying(client, report, queued):
    media = upload(client, report)
    retry = client.post(f"/api/v1/reports/{report['id']}/media/{media['id']}/process")
    assert retry.status_code == 409
    assert client.post(f"/api/v1/reports/{report['id']}/generate").status_code == 409


def test_a_lost_run_can_be_retried_without_waiting_for_the_sweep(db, client, report, queued):
    media = upload(client, report)
    age(db, media["id"], 31)

    retry = client.post(f"/api/v1/reports/{report['id']}/media/{media['id']}/process")
    assert retry.status_code == 202
    assert retry.json()["processing_status"] == "pending"
    assert queued == [media["id"], media["id"]]


def test_sweep_fails_only_runs_that_were_lost(db, client, report, queued):
    lost = upload(client, report)
    recent = upload(client, report)
    age(db, lost["id"], 31)
    age(db, recent["id"], 5)

    assert tasks.fail_stuck_videos() == {"failed": 1}

    db.expire_all()
    assert db.get(MediaFile, lost["id"]).processing_status == "failed"
    assert db.get(MediaFile, lost["id"]).processing_error == video.INTERRUPTED
    assert db.get(MediaFile, recent["id"]).processing_status == "pending"


def test_runs_queued_before_the_upgrade_count_as_lost(db, client, report, queued):
    media = upload(client, report)
    row = db.get(MediaFile, media["id"])
    row.processing_started_at = None
    db.commit()
    assert video.is_stuck(row)


def test_worker_records_the_result(db, client, report, queued, monkeypatch):
    media = upload(client, report)
    monkeypatch.setattr(video, "analyze_video", lambda raw, filename: {"observations": [], "transcript": "ok"})

    tasks.process_video_task(media["id"])

    db.expire_all()
    row = db.get(MediaFile, media["id"])
    assert row.processing_status == "done" and row.analysis["transcript"] == "ok"


def test_worker_explains_a_run_that_took_too_long(db, client, report, queued, monkeypatch):
    from celery.exceptions import SoftTimeLimitExceeded

    def slow(raw, filename):
        raise SoftTimeLimitExceeded()

    media = upload(client, report)
    monkeypatch.setattr(video, "analyze_video", slow)
    tasks.process_video_task(media["id"])

    db.expire_all()
    row = db.get(MediaFile, media["id"])
    assert row.processing_status == "failed" and "too long" in row.processing_error
