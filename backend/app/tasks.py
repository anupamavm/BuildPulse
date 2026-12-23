import logging

from app.celery_app import celery

logger = logging.getLogger(__name__)


@celery.task(name="app.tasks.ping_worker")
def ping_worker():
    return {"status": "ok", "message": "Background worker is ready."}


@celery.task(name="app.tasks.send_daily_digest_if_due")
def send_daily_digest_if_due():
    """Runs every few minutes (Celery beat); sends once a day at the set time."""
    from app.database import SessionLocal
    import app.models  # noqa: F401
    from app.services import digest

    with SessionLocal() as db:
        run = digest.send_if_due(db)
        if run is None:
            return {"status": "not_due"}
        logger.info("Daily summary: %s (%s recipients)", run.status, run.recipient_count)
        return {"status": run.status, "recipients": run.recipient_count}


@celery.task(
    name="app.tasks.process_video",
    soft_time_limit=60 * 20,
    time_limit=60 * 25,
)
def process_video_task(media_id: int):
    """Extract frames and speech from an uploaded video and analyse them."""
    import app.models  # noqa: F401
    from app.services import video

    video.process_video(media_id)
    return {"media_id": media_id}


@celery.task(name="app.tasks.fail_stuck_videos")
def fail_stuck_videos():
    """Runs every few minutes; frees videos whose processing run was lost."""
    from app.database import SessionLocal
    import app.models  # noqa: F401
    from app.services import video

    with SessionLocal() as db:
        return {"failed": video.fail_stuck(db)}
