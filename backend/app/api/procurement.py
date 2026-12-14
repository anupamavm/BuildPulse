import logging
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.api.deps import (
    MANAGERS,
    PROJECT_CREATORS,
    get_accessible_project,
    get_current_user,
    require_roles,
)
from app.config import settings
from app.database import get_db
from app.models.procurement import (
    ORDER_STATUSES,
    Material,
    MaterialOrder,
    OutboundEmail,
    Vendor,
)
from app.models.project import Project
from app.models.project_stage import ProjectStage
from app.models.user import User
from app.services import mailer, procurement

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/v1",
    tags=["Materials and vendors"],
    dependencies=[Depends(get_current_user)],
)

STATUS_PATTERN = "^(" + "|".join(ORDER_STATUSES) + ")$"


# --- Schemas -----------------------------------------------------------------


class VendorWrite(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    contact_person: str | None = Field(default=None, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=2000)
    notes: str | None = Field(default=None, max_length=5000)
    is_active: bool | None = None


class VendorRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    contact_person: str | None
    email: str | None
    phone: str | None
    address: str | None
    notes: str | None
    is_active: bool


class MaterialWrite(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    unit: str | None = Field(default=None, min_length=1, max_length=30)
    lead_time_days: int | None = Field(default=None, ge=0, le=730)
    default_vendor_id: int | None = None
    notes: str | None = Field(default=None, max_length=5000)
    is_active: bool | None = None


class MaterialRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    unit: str
    lead_time_days: int
    default_vendor_id: int | None
    default_vendor: VendorRead | None
    notes: str | None
    is_active: bool


class OrderCreate(BaseModel):
    material_id: int
    quantity: float = Field(gt=0, le=1e9)
    stage_id: int | None = None
    vendor_id: int | None = None
    needed_by: date | None = None
    lead_time_days: int | None = Field(default=None, ge=0, le=730)
    notes: str | None = Field(default=None, max_length=5000)


class OrderUpdate(BaseModel):
    quantity: float | None = Field(default=None, gt=0, le=1e9)
    stage_id: int | None = None
    vendor_id: int | None = None
    needed_by: date | None = None
    lead_time_days: int | None = Field(default=None, ge=0, le=730)
    status: str | None = Field(default=None, pattern=STATUS_PATTERN)
    notes: str | None = Field(default=None, max_length=5000)


class SendOrderEmail(BaseModel):
    to: list[EmailStr] = Field(min_length=1, max_length=10)
    cc: list[EmailStr] = Field(default_factory=list, max_length=10)
    subject: str = Field(min_length=3, max_length=300)
    body: str = Field(min_length=10, max_length=20000)
    # Mark the order as placed once the email is sent.
    mark_ordered: bool = True


# --- Helpers -----------------------------------------------------------------


def _order_query():
    return select(MaterialOrder).options(
        selectinload(MaterialOrder.material).selectinload(Material.default_vendor),
        selectinload(MaterialOrder.vendor),
        selectinload(MaterialOrder.stage),
        selectinload(MaterialOrder.project),
    )


def _get_order(db: Session, order_id: int) -> MaterialOrder:
    order = db.scalar(_order_query().where(MaterialOrder.id == order_id))
    if not order:
        raise HTTPException(404, "Material order not found.")
    return order


def _vendor_for(order: MaterialOrder) -> Vendor | None:
    return order.vendor or (order.material.default_vendor if order.material else None)


def _last_emails(db: Session, order_ids: list[int]) -> dict[int, datetime]:
    if not order_ids:
        return {}
    rows = db.execute(
        select(OutboundEmail.order_id, OutboundEmail.sent_at)
        .where(OutboundEmail.order_id.in_(order_ids), OutboundEmail.status == "sent")
        .order_by(OutboundEmail.sent_at)
    ).all()
    return {order_id: sent_at for order_id, sent_at in rows}


def serialize_order(order: MaterialOrder, last_email_at: datetime | None = None) -> dict:
    vendor = _vendor_for(order)
    needed = procurement.needed_on_site(order)
    deadline = procurement.order_by(order)

    return {
        "id": order.id,
        "project_id": order.project_id,
        "project_name": order.project.name if order.project else None,
        "project_code": order.project.code if order.project else None,
        "stage_id": order.stage_id,
        "stage_name": order.stage.name if order.stage else None,
        "material_id": order.material_id,
        "material_name": order.material.name,
        "unit": order.material.unit,
        "quantity": order.quantity,
        "vendor_id": order.vendor_id,
        "vendor": (
            {
                "id": vendor.id,
                "name": vendor.name,
                "email": vendor.email,
                "contact_person": vendor.contact_person,
                "phone": vendor.phone,
            }
            if vendor
            else None
        ),
        "needed_by": order.needed_by,
        "needed_on_site": needed,
        "lead_time_days": procurement.lead_time(order),
        "lead_time_override": order.lead_time_days,
        "order_by": deadline,
        "urgency": procurement.urgency(order),
        "status": order.status,
        "notes": order.notes,
        "ordered_at": order.ordered_at,
        "delivered_at": order.delivered_at,
        "last_email_at": last_email_at,
        "created_at": order.created_at,
    }


def _check_stage(db: Session, project_id: int, stage_id: int | None) -> None:
    if stage_id is None:
        return
    stage = db.get(ProjectStage, stage_id)
    if not stage or stage.project_id != project_id:
        raise HTTPException(422, "That stage is not part of this project.")


def _check_vendor(db: Session, vendor_id: int | None) -> None:
    if vendor_id is not None and not db.get(Vendor, vendor_id):
        raise HTTPException(422, "Vendor not found.")


def _apply_status(order: MaterialOrder, new_status: str) -> None:
    now = datetime.now(timezone.utc)
    if new_status == "ordered" and order.ordered_at is None:
        order.ordered_at = now
    if new_status == "delivered":
        order.delivered_at = now
        order.ordered_at = order.ordered_at or now
    if new_status == "planned":
        order.ordered_at = None
        order.delivered_at = None
    order.status = new_status


# --- Vendors -----------------------------------------------------------------


@router.get("/vendors", response_model=list[VendorRead])
def list_vendors(
    include_inactive: bool = False,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    query = select(Vendor).order_by(Vendor.name)
    if not include_inactive:
        query = query.where(Vendor.is_active.is_(True))
    return list(db.scalars(query).all())


@router.post("/vendors", response_model=VendorRead, status_code=status.HTTP_201_CREATED)
def create_vendor(
    payload: VendorWrite,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    if not payload.name:
        raise HTTPException(422, "Vendor name is required.")

    vendor = Vendor(**payload.model_dump(exclude={"is_active"}))
    db.add(vendor)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A vendor with this name already exists.")
    db.refresh(vendor)
    return vendor


@router.patch("/vendors/{vendor_id}", response_model=VendorRead)
def update_vendor(
    vendor_id: int,
    payload: VendorWrite,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    vendor = db.get(Vendor, vendor_id)
    if not vendor:
        raise HTTPException(404, "Vendor not found.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is None and field in ("name", "is_active"):
            continue
        setattr(vendor, field, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A vendor with this name already exists.")
    db.refresh(vendor)
    return vendor


# --- Materials ---------------------------------------------------------------


@router.get("/materials", response_model=list[MaterialRead])
def list_materials(
    include_inactive: bool = False,
    _: User = Depends(require_roles(*PROJECT_CREATORS)),
    db: Session = Depends(get_db),
):
    query = (
        select(Material)
        .options(selectinload(Material.default_vendor))
        .order_by(Material.name)
    )
    if not include_inactive:
        query = query.where(Material.is_active.is_(True))
    return list(db.scalars(query).all())


@router.post("/materials", response_model=MaterialRead, status_code=status.HTTP_201_CREATED)
def create_material(
    payload: MaterialWrite,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    if not payload.name:
        raise HTTPException(422, "Material name is required.")
    _check_vendor(db, payload.default_vendor_id)

    data = payload.model_dump(exclude={"is_active"})
    data["unit"] = data["unit"] or "units"
    data["lead_time_days"] = 7 if data["lead_time_days"] is None else data["lead_time_days"]

    material = Material(**data)
    db.add(material)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A material with this name already exists.")
    db.refresh(material)
    return material


@router.patch("/materials/{material_id}", response_model=MaterialRead)
def update_material(
    material_id: int,
    payload: MaterialWrite,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    material = db.get(Material, material_id)
    if not material:
        raise HTTPException(404, "Material not found.")

    changes = payload.model_dump(exclude_unset=True)
    _check_vendor(db, changes.get("default_vendor_id"))

    for field, value in changes.items():
        if value is None and field in ("name", "unit", "lead_time_days", "is_active"):
            continue
        setattr(material, field, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A material with this name already exists.")
    db.refresh(material)
    return material


# --- Orders ------------------------------------------------------------------


@router.get("/material-orders")
def list_all_orders(
    status_filter: str | None = None,
    open_only: bool = False,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    query = _order_query()
    if status_filter:
        query = query.where(MaterialOrder.status == status_filter)
    if open_only:
        query = query.where(MaterialOrder.status.in_(("planned", "ordered")))

    orders = list(db.scalars(query).all())
    emails = _last_emails(db, [order.id for order in orders])
    rows = [serialize_order(order, emails.get(order.id)) for order in orders]
    rows.sort(key=lambda row: (row["order_by"] is None, row["order_by"] or date.max))
    return rows


@router.get("/projects/{project_id}/material-orders")
def list_project_orders(
    project_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_accessible_project(db, user, project_id)

    orders = list(
        db.scalars(_order_query().where(MaterialOrder.project_id == project_id)).all()
    )
    emails = _last_emails(db, [order.id for order in orders])
    rows = [serialize_order(order, emails.get(order.id)) for order in orders]
    rows.sort(key=lambda row: (row["order_by"] is None, row["order_by"] or date.max))
    return rows


@router.post(
    "/projects/{project_id}/material-orders",
    status_code=status.HTTP_201_CREATED,
)
def create_order(
    project_id: int,
    payload: OrderCreate,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    if not db.get(Project, project_id):
        raise HTTPException(404, "Project not found.")

    material = db.get(Material, payload.material_id)
    if not material:
        raise HTTPException(422, "Material not found.")

    _check_stage(db, project_id, payload.stage_id)
    _check_vendor(db, payload.vendor_id)

    order = MaterialOrder(
        project_id=project_id,
        created_by_id=user.id,
        status="planned",
        **payload.model_dump(),
    )
    db.add(order)
    db.commit()

    return serialize_order(_get_order(db, order.id))


@router.patch("/material-orders/{order_id}")
def update_order(
    order_id: int,
    payload: OrderUpdate,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, order_id)
    changes = payload.model_dump(exclude_unset=True)

    if "stage_id" in changes:
        _check_stage(db, order.project_id, changes["stage_id"])
    if "vendor_id" in changes:
        _check_vendor(db, changes["vendor_id"])

    new_status = changes.pop("status", None)

    for field, value in changes.items():
        if value is None and field == "quantity":
            continue
        setattr(order, field, value)

    if new_status:
        _apply_status(order, new_status)

    db.commit()
    db.expire_all()

    order = _get_order(db, order_id)
    return serialize_order(order, _last_emails(db, [order.id]).get(order.id))


@router.delete("/material-orders/{order_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_order(
    order_id: int,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, order_id)
    db.delete(order)
    db.commit()


# --- Order emails ------------------------------------------------------------


@router.get("/mail/status")
def mail_status(_: User = Depends(require_roles(*MANAGERS))):
    return {
        "configured": mailer.is_configured(),
        "from": settings.mail_from or None,
    }


@router.get("/material-orders/{order_id}/email-draft")
def order_email_draft(
    order_id: int,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, order_id)
    vendor = _vendor_for(order)
    project = order.project
    needed = procurement.needed_on_site(order)
    quantity = procurement.format_quantity(order.quantity)

    greeting = vendor.contact_person if vendor and vendor.contact_person else (
        vendor.name if vendor else "Sir/Madam"
    )
    needed_line = (
        f"Required on site by: {needed.strftime('%A, %d %B %Y')}"
        if needed
        else "Required on site: as soon as possible"
    )
    signature = "\n".join(
        line for line in (user.full_name, user.job_title, user.phone, user.email) if line
    )

    body = (
        f"Dear {greeting},\n\n"
        f"We would like to order the following for our project "
        f"{project.name} ({project.code}):\n\n"
        f"  - {order.material.name}: {quantity} {order.material.unit}\n\n"
        f"{needed_line}\n"
        f"Delivery address: {project.location}\n"
        + (f"\nNotes: {order.notes}\n" if order.notes else "")
        + "\nPlease confirm availability, price and the delivery date by "
        "replying to this email.\n\n"
        f"Kind regards,\n{signature}\n"
    )

    return {
        "to": [vendor.email] if vendor and vendor.email else [],
        "cc": [],
        "subject": (
            f"Order request: {order.material.name} ({quantity} {order.material.unit}) "
            f"- {project.code}"
        ),
        "body": body,
        "vendor_has_email": bool(vendor and vendor.email),
        "mail_configured": mailer.is_configured(),
    }


@router.post("/material-orders/{order_id}/send-email")
def send_order_email(
    order_id: int,
    payload: SendOrderEmail,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    order = _get_order(db, order_id)
    vendor = _vendor_for(order)

    if order.status in ("delivered", "cancelled"):
        raise HTTPException(409, f"This order is {order.status}.")

    record = OutboundEmail(
        order_id=order.id,
        vendor_id=vendor.id if vendor else None,
        to_email=", ".join(payload.to),
        cc=", ".join(payload.cc) or None,
        subject=payload.subject.strip(),
        body=payload.body,
        sent_by_id=user.id,
        status="sent",
    )

    try:
        mailer.send_email(
            to=list(payload.to),
            cc=list(payload.cc),
            subject=record.subject,
            body=payload.body,
            reply_to=user.email,
        )
    except mailer.MailNotConfigured as exc:
        raise HTTPException(503, str(exc))
    except Exception as exc:  # SMTP and network errors
        logger.exception("Order email failed.")
        record.status = "failed"
        record.error = str(exc)[:2000]
        db.add(record)
        db.commit()
        raise HTTPException(502, f"The email could not be sent: {exc}")

    db.add(record)
    if payload.mark_ordered and order.status == "planned":
        _apply_status(order, "ordered")
    db.commit()
    db.expire_all()

    order = _get_order(db, order_id)
    return serialize_order(order, record.sent_at)


@router.get("/material-orders/{order_id}/emails")
def order_emails(
    order_id: int,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    _get_order(db, order_id)
    emails = db.scalars(
        select(OutboundEmail)
        .where(OutboundEmail.order_id == order_id)
        .order_by(OutboundEmail.sent_at.desc())
    ).all()
    return [
        {
            "id": email.id,
            "to": email.to_email,
            "cc": email.cc,
            "subject": email.subject,
            "body": email.body,
            "status": email.status,
            "error": email.error,
            "sent_at": email.sent_at,
        }
        for email in emails
    ]
