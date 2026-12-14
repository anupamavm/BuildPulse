"""Brings the database up to date at API start-up.

1. Schema: `alembic upgrade head` (migrations live in alembic/versions).
   A database created before Alembic was added is detected and stamped at
   the baseline revision first. See MIGRATIONS.md.
2. Data: built-in templates and the super admin account from .env.

Run by hand (e.g. after changing SUPERADMIN_* in .env):

    docker compose exec api python -m app.migrations
"""

import logging
import re
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, select, text, update
from sqlalchemy.orm import Session

from app.config import settings
from app.database import Base, SessionLocal, engine
import app.models  # noqa: F401  (registers every table)
from app.models.template import ProjectTemplate
from app.models.user import User, UserRole
from app.services.project_templates import list_templates
from app.services.security import hash_password, verify_password

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
BASELINE_REVISION = "0001"

# Tables in the baseline revision. A database that has some of these but no
# alembic_version table was made by the old create_all start-up code.
BASELINE_TABLES = (
    "users", "clients", "vendors", "materials", "project_templates",
    "projects", "project_stages", "project_baseline_photos", "project_members",
    "daily_reports", "media_files", "report_stage_assessments",
    "material_orders", "outbound_emails",
)

# Columns the old start-up code added with ALTER TABLE. Applied (idempotently)
# to a pre-Alembic database so it matches the baseline before stamping.
LEGACY_SCHEMA_CHANGES = (
    "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS processing_status "
    "VARCHAR(20) NOT NULL DEFAULT 'none'",
    "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS processing_error TEXT",
    "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS analysis JSON",
    "ALTER TABLE daily_reports ALTER COLUMN status TYPE VARCHAR(20)",
    "ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS submitted_by VARCHAR(120)",
    "ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS submitted_at "
    "TIMESTAMP WITH TIME ZONE",
    "ALTER TABLE daily_reports ADD COLUMN IF NOT EXISTS review_comment TEXT",
    "ALTER TABLE project_stages ADD COLUMN IF NOT EXISTS criteria_met "
    "JSON NOT NULL DEFAULT '[]'",
    "ALTER TABLE project_stages ADD COLUMN IF NOT EXISTS duration_days INTEGER",
    "ALTER TABLE report_stage_assessments ADD COLUMN IF NOT EXISTS "
    "criteria_met JSON NOT NULL DEFAULT '[]'",
    "ALTER TABLE report_stage_assessments ADD COLUMN IF NOT EXISTS "
    "suggested_status VARCHAR(20)",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER "
    "REFERENCES clients(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS ix_projects_client_id ON projects (client_id)",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_by_id INTEGER "
    "REFERENCES users(id) ON DELETE SET NULL",
)

# Any constant; keeps two processes from migrating at the same time.
MIGRATION_LOCK_ID = 727_100_001

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def alembic_config(connection=None) -> Config:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    # Keep the app's logging set-up.
    config.attributes["configure_logger"] = False
    if connection is not None:
        config.attributes["connection"] = connection
    return config


def _adopt_legacy_database(connection) -> None:
    """Bring a pre-Alembic database to the baseline and stamp it."""
    logger.info("Database predates Alembic; bringing it to the baseline.")

    baseline = [Base.metadata.tables[name] for name in BASELINE_TABLES]
    Base.metadata.create_all(bind=connection, tables=baseline, checkfirst=True)

    for statement in LEGACY_SCHEMA_CHANGES:
        connection.execute(text(statement))

    command.stamp(alembic_config(connection), BASELINE_REVISION)


def upgrade_schema() -> None:
    with engine.begin() as connection:
        connection.execute(
            text("SELECT pg_advisory_xact_lock(:id)"), {"id": MIGRATION_LOCK_ID}
        )

        tables = set(inspect(connection).get_table_names())
        if "alembic_version" not in tables and tables & set(BASELINE_TABLES):
            _adopt_legacy_database(connection)

        command.upgrade(alembic_config(connection), "head")


def reset_interrupted_jobs() -> None:
    # Background jobs die with the process; don't leave videos stuck.
    with engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE media_files SET processing_status = 'failed', "
                "processing_error = 'Processing was interrupted. Retry.' "
                "WHERE processing_status IN ('pending', 'processing')"
            )
        )


def seed_templates(db: Session) -> None:
    """Add built-in templates that don't exist yet. Edits are kept."""
    existing = set(db.scalars(select(ProjectTemplate.key)).all())

    for template in list_templates():
        if template["id"] in existing:
            continue

        db.add(
            ProjectTemplate(
                key=template["id"],
                name=template["name"],
                summary=template["summary"],
                project_type=template["project_type"],
                stages=template["stages"],
                materials=[],
                is_builtin=True,
            )
        )

    db.commit()


def sync_super_admin(db: Session) -> None:
    """Create or update the one super admin from SUPERADMIN_* in .env."""
    email = settings.superadmin_email.strip().lower()
    password = settings.superadmin_password

    if not email or not password:
        logger.warning(
            "SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD are not set in .env; "
            "no super admin account is available."
        )
        return

    if not EMAIL_PATTERN.match(email):
        logger.error("SUPERADMIN_EMAIL %r is not a valid email address.", email)
        return

    if len(password) < 10:
        logger.error("SUPERADMIN_PASSWORD must be at least 10 characters.")
        return

    user = db.scalar(select(User).where(User.email == email))

    if user is None:
        db.add(
            User(
                email=email,
                full_name=settings.superadmin_name.strip() or "Super Admin",
                role=UserRole.SUPER_ADMIN,
                password_hash=hash_password(password),
                is_active=True,
            )
        )
        logger.info("Created the super admin account %s.", email)
    else:
        user.role = UserRole.SUPER_ADMIN
        user.is_active = True
        user.must_change_password = False
        user.full_name = settings.superadmin_name.strip() or user.full_name

        if not verify_password(password, user.password_hash):
            user.password_hash = hash_password(password)
            # Sign out sessions that used the old password.
            user.token_version += 1
            logger.info("Updated the super admin password from .env.")

    # Only the .env account is a super admin; retire any earlier one.
    retired = db.execute(
        update(User)
        .where(User.role == UserRole.SUPER_ADMIN, User.email != email, User.is_active)
        .values(is_active=False, token_version=User.token_version + 1)
    )

    if retired.rowcount:
        logger.warning(
            "Deactivated %s super admin account(s) not matching SUPERADMIN_EMAIL.",
            retired.rowcount,
        )

    db.commit()


def sync_data() -> None:
    with SessionLocal() as db:
        seed_templates(db)
        sync_super_admin(db)


def run_migrations(*, schema: bool = True) -> None:
    if schema:
        upgrade_schema()
    reset_interrupted_jobs()
    sync_data()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_migrations()
    print("Database is up to date.")
