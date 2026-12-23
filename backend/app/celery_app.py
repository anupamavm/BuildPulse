from celery import Celery

from app.config import settings

celery = Celery(
    "construction_reporter",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.tasks"],
)

celery.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    # Needs the "beat" service (docker-compose.yml). The task itself checks
    # the send time and timezone admins set in the app.
    beat_schedule={
        "daily-summary-check": {
            "task": "app.tasks.send_daily_digest_if_due",
            "schedule": 300.0,
        },
        "stuck-video-check": {
            "task": "app.tasks.fail_stuck_videos",
            "schedule": 300.0,
        },
    },
)
