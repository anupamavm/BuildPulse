"""Order timing for project materials.

The order-by date is when the order must be placed so it arrives in time:
the date the material is needed on site minus the supplier's lead time.
"""

from datetime import date, timedelta

from app.config import settings
from app.models.procurement import MaterialOrder


def needed_on_site(order: MaterialOrder) -> date | None:
    if order.needed_by:
        return order.needed_by
    if order.stage is not None:
        return order.stage.planned_start_date
    return None


def lead_time(order: MaterialOrder) -> int:
    if order.lead_time_days is not None:
        return order.lead_time_days
    return order.material.lead_time_days if order.material else 0


def order_by(order: MaterialOrder) -> date | None:
    needed = needed_on_site(order)
    return needed - timedelta(days=lead_time(order)) if needed else None


def urgency(order: MaterialOrder, today: date | None = None) -> str:
    """One of: overdue, due_soon, scheduled, unscheduled, late_delivery, done."""
    today = today or date.today()

    if order.status in ("delivered", "cancelled"):
        return "done"

    if order.status == "ordered":
        needed = needed_on_site(order)
        return "late_delivery" if needed and needed < today else "done"

    deadline = order_by(order)
    if deadline is None:
        return "unscheduled"
    if deadline < today:
        return "overdue"
    if deadline <= today + timedelta(days=settings.order_reminder_days):
        return "due_soon"
    return "scheduled"


def format_quantity(quantity: float) -> str:
    return f"{quantity:g}"
