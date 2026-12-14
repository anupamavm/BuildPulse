import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import MANAGERS, get_current_user, require_roles
from app.database import get_db
from app.models.procurement import Material
from app.models.project import ProjectType
from app.models.template import ProjectTemplate
from app.models.user import User
from app.services.project_templates import list_templates

router = APIRouter(
    prefix="/api/v1/project-templates",
    tags=["Project templates"],
    dependencies=[Depends(get_current_user)],
)


def _clean_lines(items: list[str]) -> list[str]:
    return [item.strip() for item in items if item and item.strip()]


class TemplateStage(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    duration_days: int = Field(default=7, ge=1, le=3650)
    description: str = Field(default="", max_length=3000)
    activities: list[str] = Field(default_factory=list, max_length=100)
    completion_criteria: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("activities", "completion_criteria")
    @classmethod
    def strip_blank_lines(cls, items: list[str]) -> list[str]:
        return _clean_lines(items)


class TemplateMaterial(BaseModel):
    material_id: int
    quantity: float = Field(gt=0, le=1_000_000_000)
    # Name of the stage it is needed for, or none.
    stage_name: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("stage_name", "notes")
    @classmethod
    def blank_to_none(cls, value: str | None) -> str | None:
        return (value or "").strip() or None


class TemplateWrite(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    summary: str = Field(default="", max_length=2000)
    project_type: ProjectType = ProjectType.OTHER
    stages: list[TemplateStage] = Field(min_length=1, max_length=200)
    materials: list[TemplateMaterial] = Field(default_factory=list, max_length=500)


class TemplateRead(BaseModel):
    # "id" is the template key, which the project wizard already uses.
    id: str
    name: str
    summary: str
    project_type: str
    stages: list[dict]
    # Each item also carries the material's name, unit, lead time and
    # whether it is still in the catalog ("available").
    materials: list[dict]
    is_builtin: bool
    updated_at: str


def _material_lookup(db: Session, templates: list[ProjectTemplate]) -> dict[int, Material]:
    ids = {
        item.get("material_id")
        for template in templates
        for item in (template.materials or [])
    }
    ids.discard(None)
    if not ids:
        return {}
    return {
        material.id: material
        for material in db.scalars(select(Material).where(Material.id.in_(ids))).all()
    }


def _read(template: ProjectTemplate, materials: dict[int, Material]) -> dict:
    items = []
    for item in template.materials or []:
        material = materials.get(item.get("material_id"))
        items.append(
            {
                **item,
                "material_name": material.name if material else "Removed material",
                "unit": material.unit if material else "",
                "lead_time_days": material.lead_time_days if material else None,
                "available": bool(material and material.is_active),
            }
        )

    return {
        "id": template.key,
        "name": template.name,
        "summary": template.summary,
        "project_type": template.project_type,
        "stages": template.stages,
        "materials": items,
        "is_builtin": template.is_builtin,
        "updated_at": template.updated_at.isoformat(),
    }


def _read_one(db: Session, template: ProjectTemplate) -> dict:
    return _read(template, _material_lookup(db, [template]))


def _clean_materials(db: Session, payload: TemplateWrite) -> list[dict]:
    stage_names = {stage.name.strip() for stage in payload.stages}
    ids = {item.material_id for item in payload.materials}

    if ids:
        found = set(db.scalars(select(Material.id).where(Material.id.in_(ids))).all())
        if found != ids:
            raise HTTPException(422, "A material in the template is not in the catalog.")

    cleaned = []
    for item in payload.materials:
        if item.stage_name and item.stage_name not in stage_names:
            raise HTTPException(
                422,
                f'Material is linked to the stage "{item.stage_name}", '
                "which is not in this template.",
            )
        cleaned.append(item.model_dump())
    return cleaned


def _get(db: Session, key: str) -> ProjectTemplate:
    template = db.scalar(
        select(ProjectTemplate).where(
            ProjectTemplate.key == key, ProjectTemplate.is_active.is_(True)
        )
    )
    if not template:
        raise HTTPException(404, "Template not found.")
    return template


def _new_key(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:40] or "template"
    return f"{slug}_{secrets.token_hex(3)}"


@router.get("", response_model=list[TemplateRead])
def list_project_templates(db: Session = Depends(get_db)):
    templates = db.scalars(
        select(ProjectTemplate)
        .where(ProjectTemplate.is_active.is_(True))
        .order_by(ProjectTemplate.is_builtin.desc(), ProjectTemplate.name)
    ).all()
    lookup = _material_lookup(db, list(templates))
    return [_read(template, lookup) for template in templates]


@router.get("/{key}", response_model=TemplateRead)
def get_project_template(key: str, db: Session = Depends(get_db)):
    return _read_one(db, _get(db, key))


@router.post("", response_model=TemplateRead, status_code=status.HTTP_201_CREATED)
def create_project_template(
    payload: TemplateWrite,
    user: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    template = ProjectTemplate(
        key=_new_key(payload.name),
        name=payload.name.strip(),
        summary=payload.summary.strip(),
        project_type=payload.project_type.value,
        stages=[stage.model_dump() for stage in payload.stages],
        materials=_clean_materials(db, payload),
        created_by_id=user.id,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return _read_one(db, template)


@router.put("/{key}", response_model=TemplateRead)
def update_project_template(
    key: str,
    payload: TemplateWrite,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    template = _get(db, key)
    template.name = payload.name.strip()
    template.summary = payload.summary.strip()
    template.project_type = payload.project_type.value
    template.stages = [stage.model_dump() for stage in payload.stages]
    template.materials = _clean_materials(db, payload)
    db.commit()
    db.refresh(template)
    return _read_one(db, template)


@router.post("/{key}/reset", response_model=TemplateRead)
def reset_project_template(
    key: str,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    """Restore a built-in template to the version shipped with the app."""
    template = _get(db, key)
    original = next((item for item in list_templates() if item["id"] == key), None)

    if not template.is_builtin or original is None:
        raise HTTPException(409, "Only built-in templates can be reset.")

    template.name = original["name"]
    template.summary = original["summary"]
    template.project_type = original["project_type"]
    template.stages = original["stages"]
    # Built-in templates ship without materials; keep the ones whose stage
    # is still there.
    names = {stage["name"] for stage in original["stages"]}
    template.materials = [
        item for item in (template.materials or [])
        if not item.get("stage_name") or item["stage_name"] in names
    ]
    db.commit()
    db.refresh(template)
    return _read_one(db, template)


@router.delete("/{key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_template(
    key: str,
    _: User = Depends(require_roles(*MANAGERS)),
    db: Session = Depends(get_db),
):
    # Existing projects copied the stages, so they are not affected.
    template = _get(db, key)
    template.is_active = False
    db.commit()
