from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.user import UserRole


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    phone: str | None
    job_title: str | None
    role: UserRole
    is_active: bool
    must_change_password: bool
    receive_digest: bool = True
    last_login_at: datetime | None
    created_at: datetime


class UserBrief(BaseModel):
    """What any signed-in user may see about a colleague."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    email: str
    phone: str | None
    job_title: str | None
    role: UserRole


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    job_title: str | None = Field(default=None, max_length=120)
    role: UserRole
    password: str = Field(min_length=8, max_length=200)


class UserUpdate(BaseModel):
    email: EmailStr | None = None
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    job_title: str | None = Field(default=None, max_length=120)
    role: UserRole | None = None
    is_active: bool | None = None
    # Daily summary email (admins only).
    receive_digest: bool | None = None


class PreferencesUpdate(BaseModel):
    receive_digest: bool


class PasswordReset(BaseModel):
    password: str = Field(min_length=8, max_length=200)


class ClientBase(BaseModel):
    contact_person: str | None = Field(default=None, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=2000)
    notes: str | None = Field(default=None, max_length=5000)


class ClientCreate(ClientBase):
    name: str = Field(min_length=2, max_length=160)


class ClientUpdate(ClientBase):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    is_active: bool | None = None


class ClientRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    contact_person: str | None
    email: str | None
    phone: str | None
    address: str | None
    notes: str | None
    is_active: bool
    created_at: datetime
