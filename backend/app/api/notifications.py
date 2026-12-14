"""Action items for the signed-in user (see app/services/notifications.py)."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, project_scope
from app.database import get_db
from app.models.user import User
from app.services import notifications

router = APIRouter(prefix="/api/v1", tags=["Notifications"])


@router.get("/notifications")
def list_notifications(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return notifications.collect(db, user.role, project_scope(user))
