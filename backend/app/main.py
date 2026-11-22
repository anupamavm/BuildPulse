
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import Base, engine
from app.api.project import router as projects_router
from app.api.report import router as reports_router
from app.models.project import Project  # Register model
from app.models.report import DailyReport, MediaFile  # Register models
from app.models.project import Project
from app.models.project_stage import ProjectStage
from app.models.project_baseline_photo import ProjectBaselinePhoto
from app.models.report import DailyReport, MediaFile
from app.models.report_stage_assessment import ReportStageAssessment

@asynccontextmanager
async def lifespan(app: FastAPI):
    # For local MVP development only.
    Base.metadata.create_all(bind=engine)

    # create_all does not add columns to existing tables.
    with engine.begin() as connection:
        for statement in (
            "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS processing_status "
            "VARCHAR(20) NOT NULL DEFAULT 'none'",
            "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS processing_error TEXT",
            "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS analysis JSON",
        ):
            connection.execute(text(statement))

        # Background jobs die with the process; don't leave videos stuck.
        connection.execute(
            text(
                "UPDATE media_files SET processing_status = 'failed', "
                "processing_error = 'Processing was interrupted. Retry.' "
                "WHERE processing_status IN ('pending', 'processing')"
            )
        )

    yield


app = FastAPI(
    title="Construction Site Reporter API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects_router)
app.include_router(reports_router)


@app.get("/")
def root():
    return {
        "name": "Construction Site Reporter API",
        "docs": "/docs",
    }


@app.get("/health")
def health():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))

        return {
            "status": "ok",
            "database": "connected",
        }

    except SQLAlchemyError:
        return {
            "status": "degraded",
            "database": "disconnected",
        }
