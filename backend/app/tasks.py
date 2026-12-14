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
