"""Import every model so foreign keys resolve wherever models are used."""

from app.models.user import Client, ProjectMember, User, UserRole  # noqa: F401
from app.models.project import Project  # noqa: F401
from app.models.project_stage import ProjectStage  # noqa: F401
from app.models.project_baseline_photo import ProjectBaselinePhoto  # noqa: F401
from app.models.report import DailyReport, MediaFile  # noqa: F401
from app.models.report_stage_assessment import ReportStageAssessment  # noqa: F401
from app.models.template import ProjectTemplate  # noqa: F401
from app.models.procurement import (  # noqa: F401
    Material,
    MaterialOrder,
    OutboundEmail,
    Vendor,
)
from app.models.digest import AppSetting, DigestRecipient, DigestRun  # noqa: F401
from app.models.weekly_summary import WeeklySummary  # noqa: F401
