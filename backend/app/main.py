
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.config import settings
from app.database import engine
from app.api.assist import router as assist_router
from app.api.auth import router as auth_router
from app.api.digest import router as digest_router
from app.api.insights import portfolio_router, router as insights_router
from app.api.notifications import router as notifications_router
from app.api.procurement import router as procurement_router
from app.api.project import router as projects_router
from app.api.report import router as reports_router
from app.api.templates import router as templates_router
from app.api.users import router as users_router
from app.migrations import run_migrations


@asynccontextmanager
async def lifespan(app: FastAPI):
    # alembic upgrade head (unless turned off), built-in templates and the
    # super admin from .env.
    run_migrations(schema=settings.run_migrations_on_startup)
    yield


app = FastAPI(
    title="Construction Site Reporter API",
    version="0.5.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(users_router)
app.include_router(projects_router)
app.include_router(reports_router)
app.include_router(templates_router)
app.include_router(procurement_router)
app.include_router(notifications_router)
app.include_router(digest_router)
app.include_router(insights_router)
app.include_router(portfolio_router)
app.include_router(assist_router)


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
