"""Shared test set-up.

Tests run against a separate Postgres database: the app's DATABASE_URL
with "_test" added to the database name (or TEST_DATABASE_URL if set).
It is created when missing, migrated to head, and emptied before each
test, so the real database is never touched.

    docker compose exec api pip install -r requirements-dev.txt
    docker compose exec api pytest
"""

import os

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

# Point the app at the test database before anything imports app.config.
_base_url = os.environ.get("DATABASE_URL", "")
_test_url = os.environ.get("TEST_DATABASE_URL")
if not _test_url:
    if not _base_url:
        raise RuntimeError("Set DATABASE_URL (or TEST_DATABASE_URL) to run the tests.")
    url = make_url(_base_url)
    _test_url = url.set(database=f"{url.database}_test").render_as_string(hide_password=False)

if "test" not in (make_url(_test_url).database or ""):
    raise RuntimeError(f"Refusing to run tests on a database without 'test' in its name: {_test_url}")

os.environ["DATABASE_URL"] = _test_url
os.environ.setdefault("JWT_SECRET", "test-secret-not-for-production-use-0123456789")
os.environ["RUN_MIGRATIONS_ON_STARTUP"] = "false"

import pytest  # noqa: E402


def _create_database_if_missing(url_string: str) -> None:
    url = make_url(url_string)
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        exists = connection.scalar(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": url.database}
        )
        if not exists:
            connection.execute(text(f'CREATE DATABASE "{url.database}"'))
    admin.dispose()


@pytest.fixture(scope="session", autouse=True)
def _database():
    _create_database_if_missing(_test_url)

    from alembic import command

    from app.migrations import alembic_config

    command.upgrade(alembic_config(), "head")
    yield


@pytest.fixture(autouse=True)
def _clean_tables(_database):
    """Empty every table before each test."""
    from app.database import Base, engine

    # DELETE, children first: much faster than TRUNCATE for tiny tables.
    with engine.begin() as connection:
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())
    yield


@pytest.fixture
def db():
    from app.database import SessionLocal

    session = SessionLocal()
    yield session
    session.close()


@pytest.fixture
def client():
    """API client; call client.as_user(user) to choose who is signed in."""
    from fastapi.testclient import TestClient

    from app.api.deps import get_current_user
    from app.main import app

    current = {"user": None}

    def signed_in():
        if current["user"] is None:
            from fastapi import HTTPException

            raise HTTPException(401, "Please sign in.")
        return current["user"]

    app.dependency_overrides[get_current_user] = signed_in
    test_client = TestClient(app)
    test_client.as_user = lambda user: current.__setitem__("user", user)
    yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def make_user(db):
    from app.models.user import User, UserRole

    def make(role: UserRole = UserRole.ADMIN, **values) -> User:
        count = make.count = getattr(make, "count", 0) + 1
        user = User(
            email=values.pop("email", f"user{count}@example.com"),
            full_name=values.pop("full_name", f"User {count}"),
            role=role,
            password_hash="not-used",
            is_active=True,
            **values,
        )
        db.add(user)
        db.commit()
        return user

    return make


@pytest.fixture
def make_project(db):
    from datetime import date, timedelta

    from app.models.project import Project, ProjectType

    def make(code: str = "P-1", *, start_days_ago: int = 60, end_in_days: int | None = 60, **values) -> Project:
        today = date.today()
        project = Project(
            name=values.pop("name", f"Project {code}"),
            code=code,
            client_name=values.pop("client_name", "Client"),
            location=values.pop("location", "Colombo"),
            project_type=values.pop("project_type", ProjectType.COMMERCIAL),
            start_date=today - timedelta(days=start_days_ago),
            expected_completion_date=today + timedelta(days=end_in_days) if end_in_days is not None else None,
            **values,
        )
        db.add(project)
        db.commit()
        return project

    return make


@pytest.fixture
def fake_ai(monkeypatch):
    """Replace AI calls with a canned JSON answer; records the prompts."""
    import json
    from types import SimpleNamespace

    from app.services import ai

    calls: list[dict] = []
    answer: dict = {}

    def chat(_client, **kwargs):
        calls.append(kwargs)
        message = SimpleNamespace(content=json.dumps(answer))
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])

    monkeypatch.setattr(ai, "_chat", chat)
    monkeypatch.setattr(ai, "_client", lambda: None)
    return SimpleNamespace(calls=calls, answer=answer)


@pytest.fixture
def outbox(monkeypatch):
    """Capture outgoing email instead of sending it."""
    from app.services import mailer

    sent: list[dict] = []

    def send_email(**kwargs):
        sent.append(kwargs)
        return f"<test-{len(sent)}@example.com>"

    monkeypatch.setattr(mailer, "is_configured", lambda: True)
    monkeypatch.setattr(mailer, "send_email", send_email)
    return sent


@pytest.fixture
def bucket(monkeypatch):
    """In-memory object storage."""
    from app.services import storage

    objects: dict[str, bytes] = {}
    monkeypatch.setattr(storage, "upload", lambda object_key, data, content_type=None: objects.__setitem__(object_key, data))
    monkeypatch.setattr(storage, "download", lambda object_key: objects[object_key])
    monkeypatch.setattr(storage, "delete", lambda object_key: objects.pop(object_key, None))
    return objects
