"""Database migrations and seed data, run at API start-up.

There is no Alembic yet, so every step here is idempotent and safe to run on
each start. To re-apply after changing .env without restarting the API:

    docker compose exec api python -m app.migrations
"""

import logging
import re

from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from app.config import settings
from app.database import Base, SessionLocal, engine
import app.models  # noqa: F401  (registers every table)
from app.models.template import ProjectTemplate
from app.models.user import User, UserRole
from app.services.project_templates import list_templates
from app.services.security import hash_password, verify_password

logger = logging.getLogger(__name__)

# create_all does not add columns to existing tables.
SCHEMA_CHANGES = (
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
    # Accounts, clients and ownership.
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER "
    "REFERENCES clients(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS ix_projects_client_id ON projects (client_id)",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS created_by_id INTEGER "
    "REFERENCES users(id) ON DELETE SET NULL",
)

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def migrate_schema() -> None:
    Base.metadata.create_all(bind=engine)

    with engine.begin() as connection:
        for statement in SCHEMA_CHANGES:
            connection.execute(text(statement))

        # Background jobs die with the process; don't leave videos stuck.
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


def run_migrations() -> None:
    migrate_schema()

    with SessionLocal() as db:
        seed_templates(db)
        sync_super_admin(db)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_migrations()
    print("Migrations applied.")
