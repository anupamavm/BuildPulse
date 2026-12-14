import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import PROJECT_CREATORS, require_roles
from app.config import settings
from app.services import ai

logger = logging.getLogger(__name__)

# Writing help is for people who write plans and reports.
router = APIRouter(
    prefix="/api/v1",
    tags=["Writing assistance"],
    dependencies=[Depends(require_roles(*PROJECT_CREATORS))],
)


class AssistRequest(BaseModel):
    mode: Literal["rewrite", "continue"]
    text: str = Field(default="", max_length=8000)
    field: str = Field(default="text", max_length=120)
    context: str | None = Field(default=None, max_length=2000)
    # True when the field holds one item per line (activities, criteria).
    list_mode: bool = False


class AssistResponse(BaseModel):
    suggestion: str


ASSIST_SYSTEM_PROMPT = """You help construction project managers and site
supervisors write clear project documentation.

Rules:
- Write in plain, professional construction language.
- Keep the writer's language (if they write in another language, answer in it).
- Never invent quantities, names, dates, measurements or events.
- Return only the requested text. No preamble, no quotes, no markdown,
  no bullet symbols or numbering."""


def _instruction(payload: AssistRequest) -> str:
    if payload.mode == "rewrite":
        if payload.list_mode:
            return (
                "Rewrite these items so each one is clear, concise and "
                "specific. Keep every item and its meaning, fix spelling, "
                "and do not add new items. Return one item per line."
            )
        return (
            "Rewrite this text so it is clear, concise and professional. "
            "Keep every fact and fix spelling and grammar. Do not add "
            "new facts."
        )

    if payload.list_mode:
        return (
            "Suggest 2 to 4 additional items that naturally belong in this "
            "list and are not already in it. Return only the new items, "
            "one per line."
        )

    if payload.text.strip():
        return (
            "Suggest the next one or two sentences that naturally continue "
            "this text. Return only the new sentences, not the existing text."
        )

    return (
        "Write a short first draft (one to three sentences) for this field. "
        "Keep it generic where details are unknown."
    )


@router.post("/ai/assist", response_model=AssistResponse)
def assist_writing(payload: AssistRequest):
    if payload.mode == "rewrite" and not payload.text.strip():
        raise HTTPException(422, "Write something first, then rewrite it.")

    try:
        client = ai.small_task_client()
    except ai.AIConfigError as exc:
        raise HTTPException(503, str(exc))

    user_message = (
        f"Field: {payload.field}\n"
        f"Context: {payload.context or 'Not provided'}\n\n"
        f"Task: {_instruction(payload)}\n\n"
        f"Current text:\n{payload.text.strip() or '(empty)'}"
    )

    try:
        completion = client.chat.completions.create(
            model=settings.groq_small_model,
            messages=[
                {"role": "system", "content": ASSIST_SYSTEM_PROMPT},
                {"role": "user", "content": user_message},
            ],
            temperature=0.4,
            max_completion_tokens=1024,
            reasoning_effort="low",
        )
    except Exception:
        logger.exception("Groq writing assistance failed.")
        raise HTTPException(
            502,
            "The writing assistant is unavailable. Try again shortly.",
        )

    suggestion = (completion.choices[0].message.content or "").strip()

    if payload.list_mode:
        lines = [
            line.strip().lstrip("-*•").strip()
            for line in suggestion.splitlines()
        ]
        suggestion = "\n".join(line for line in lines if line)

    if not suggestion:
        raise HTTPException(502, "The writing assistant returned no text.")

    return AssistResponse(suggestion=suggestion)
