from app.celery_app import celery


@celery.task(name="app.tasks.ping_worker")
def ping_worker():
    return {"status": "ok", "message": "Background worker is ready."}
