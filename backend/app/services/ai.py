
import base64
import json
import logging
import subprocess
import tempfile

from pathlib import Path

from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    OpenAI,
)

from app.config import settings
from app.models.report import DailyReport, MediaKind
from app.schemas.report import ReportContent
from app.services import storage

logger = logging.getLogger(__name__)

MAX_IMAGES = 20
MAX_GROQ_IMAGES = 6
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_AUDIO_BYTES = 15 * 1024 * 1024
MAX_PREVIOUS_REPORTS = 5

GROQ_TEXT_MODEL = "openai/gpt-oss-120b"
GROQ_VISION_MODEL = "qwen/qwen3.8-27b"
GROQ_TRANSCRIPTION_MODEL = "whisper-large-v3-turbo"

GROQ_BASE_URL = "https://api.groq.com/openai/v1"

AUDIO_FORMATS = {
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
}

SYSTEM_PROMPT = """You are an assistant for construction site supervisors.

Produce a structured daily site report as JSON with exactly these keys:
summary (string), work_completed, workforce, equipment, materials,
delays_and_issues, safety_observations, next_steps (each a list of short strings).

Use only facts from the supervisor's notes, transcripts, video observations and photos.
Never invent quantities, names or events. Use an empty list when nothing is known."""


STAGE_IDENTIFICATION_PROMPT = """You are an experienced construction progress analyst.

Your task is to identify which of the project's DEFINED construction stages
are supported by the evidence collected for this daily report.

IMPORTANT RULES:

1. Use ONLY the stages supplied in the project stage list.
2. A project may have multiple relevant stages at the same time.
3. Do not assume every project follows the same construction sequence.
4. Compare today's evidence with the project's baseline photos when available.
5. Compare today's evidence with previous reports to understand progress.
6. Use written notes, audio transcripts, video observations and photos together.
7. Do not claim that work is complete merely because a photo looks close to
   completion.
8. Do not claim that an inspection passed, work was approved, or a hidden
   installation is correct unless the evidence explicitly supports it.
9. Distinguish visible work from work that cannot be verified visually.
10. Do not invent progress percentages.
11. A stage can be relevant even if work is only partially complete.
12. Do not select a stage just because it is next in the planned sequence.
13. If the evidence is insufficient or ambiguous, return no assessment rather
    than guessing.
14. Confidence must represent how strongly the supplied evidence supports
    the stage identification, between 0.0 and 1.0.
15. evidence_media_ids must contain only IDs of today's report media files
    supplied in the evidence. Never include baseline photo IDs.
16. Observations must describe what the evidence actually shows.
17. Progress observations should explain what appears to have changed,
    continued or remained incomplete. Do not invent exact percentages.
18. Progress is measured only against each stage's completion_criteria.
    In criteria_met, list the stage's completion criteria (copied exactly
    as written) that today's evidence clearly shows are met. Leave out
    criteria listed in criteria_already_met and criteria that cannot be
    verified from the evidence.
19. suggested_status is "completed" only when every completion criterion
    is either in criteria_already_met or clearly met today. Otherwise use
    "in_progress".
20. Use each stage's activities to recognise which stage the visible work
    belongs to.
21. In activities_seen, list the stage's activities (copied exactly as
    written) that today's evidence shows were worked on. Leave out
    activities the evidence does not clearly show.

Return valid JSON with this exact structure:

{
  "assessments": [
    {
      "stage_id": 123,
      "confidence_score": 0.85,
      "observations": [
        "Visible observation supported by the evidence"
      ],
      "progress_observations": [
        "Progress comparison or remaining work supported by the evidence"
      ],
      "evidence_media_ids": [10, 11],
      "criteria_met": [
        "Completion criterion copied exactly from the stage"
      ],
      "activities_seen": [
        "Activity copied exactly from the stage"
      ],
      "suggested_status": "in_progress"
    }
  ]
}

Return an empty assessments array if no project stage can be identified
reliably. Return no markdown or additional commentary."""


class AIConfigError(Exception):
    pass


class UnsupportedMediaError(Exception):
    pass


def _client() -> OpenAI:
    """Gemini primary client."""
    if not settings.gemini_api_key:
        raise AIConfigError("GEMINI_API_KEY is not configured.")

    return OpenAI(
        api_key=settings.gemini_api_key,
        base_url=settings.gemini_base_url,
        max_retries=1,
        timeout=120,
    )


def _groq_client() -> OpenAI:
    """Groq fallback client."""
    if not settings.groq_api_key:
        raise AIConfigError("GROQ_API_KEY is not configured.")

    return OpenAI(
        api_key=settings.groq_api_key,
        base_url=settings.groq_base_url or GROQ_BASE_URL,
        max_retries=2,
        timeout=60,
    )


def _gemini_chat(client: OpenAI, **kwargs):
    """Call Gemini without switching providers."""
    return client.chat.completions.create(
        model=settings.ai_model,
        **kwargs,
    )


def _prepare_groq_messages(messages: list[dict]) -> list[dict]:
    """Limit image inputs to the Groq vision model's supported image count."""
    prepared = []

    for message in messages:
        copied = dict(message)
        content = copied.get("content")

        if isinstance(content, list):
            text_parts = [
                part for part in content
                if part.get("type") != "image_url"
            ]

            image_parts = [
                part for part in content
                if part.get("type") == "image_url"
            ]

            if len(image_parts) > MAX_GROQ_IMAGES:
                logger.warning(
                    "Groq vision supports up to %s images. "
                    "Using the first %s images.",
                    MAX_GROQ_IMAGES,
                    MAX_GROQ_IMAGES,
                )

            copied["content"] = (
                text_parts + image_parts[:MAX_GROQ_IMAGES]
            )

        prepared.append(copied)

    return prepared


def _chat(client: OpenAI, **kwargs):
    """Try Gemini first, then Groq fallback."""
    try:
        return _gemini_chat(client, **kwargs)

    except (
        APIConnectionError,
        APITimeoutError,
        APIStatusError,
    ) as exc:
        logger.warning(
            "Gemini failed (%s). Switching to Groq.",
            type(exc).__name__,
        )

        groq = _groq_client()
        messages = kwargs.get("messages", [])

        has_images = any(
            isinstance(message.get("content"), list)
            and any(
                part.get("type") == "image_url"
                for part in message["content"]
            )
            for message in messages
        )

        model = (
            GROQ_VISION_MODEL
            if has_images
            else GROQ_TEXT_MODEL
        )

        groq_kwargs = dict(kwargs)
        groq_kwargs["messages"] = _prepare_groq_messages(messages)

        try:
            logger.info("Calling Groq model: %s", model)

            result = groq.chat.completions.create(
                model=model,
                **groq_kwargs,
            )

            logger.info("Groq fallback completed successfully.")

            return result

        except Exception:
            logger.exception("Groq fallback failed.")
            raise


def small_task_client() -> OpenAI:
    """Groq client reserved for small, fast text tasks."""
    return _groq_client()


def _groq_transcribe(raw: bytes, audio_format: str) -> str:
    """Transcribe audio using Groq Whisper."""
    client = _groq_client()

    mime_type = (
        "audio/wav" if audio_format == "wav" else "audio/mpeg"
    )

    result = client.audio.transcriptions.create(
        model=GROQ_TRANSCRIPTION_MODEL,
        file=(
            f"recording.{audio_format}",
            raw,
            mime_type,
        ),
        response_format="text",
    )

    return str(result).strip()


def transcribe_bytes(
    client: OpenAI,
    raw: bytes,
    audio_format: str,
) -> str:
    """Use Groq Whisper first, then Gemini as fallback."""
    if len(raw) > MAX_AUDIO_BYTES:
        raise UnsupportedMediaError(
            "Audio file is too large to transcribe."
        )

    try:
        logger.info("Transcribing audio with Groq Whisper.")
        return _groq_transcribe(raw, audio_format)

    except Exception:
        logger.exception(
            "Groq Whisper transcription failed. Trying Gemini."
        )

    try:
        completion = _gemini_chat(
            client,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": (
                                "Transcribe this audio verbatim. "
                                "Return only the transcript. "
                                "If there is no speech, return "
                                "an empty string."
                            ),
                        },
                        {
                            "type": "input_audio",
                            "input_audio": {
                                "data": base64.b64encode(raw).decode(),
                                "format": audio_format,
                            },
                        },
                    ],
                }
            ],
        )

        return (
            completion.choices[0].message.content or ""
        ).strip()

    except Exception:
        logger.exception(
            "Gemini transcription fallback also failed."
        )
        raise


def to_mp3(raw: bytes) -> bytes:
    """Convert audio formats to mono MP3 for transcription."""
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "input"
        target = Path(tmp) / "audio.mp3"
        source.write_bytes(raw)

        try:
            result = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    str(source),
                    "-vn",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-b:a",
                    "32k",
                    str(target),
                ],
                capture_output=True,
                timeout=120,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise UnsupportedMediaError(
                "Audio conversion timed out."
            )

        if result.returncode != 0 or not target.exists():
            raise UnsupportedMediaError(
                "This audio file could not be converted."
            )

        return target.read_bytes()


def transcribe_audio(
    client: OpenAI,
    report: DailyReport,
) -> str:
    parts: list[str] = []

    for item in report.media:
        if item.kind != MediaKind.AUDIO:
            continue

        raw = storage.download(item.object_key)

        audio_format = AUDIO_FORMATS.get(
            item.content_type.split(";")[0]
        )

        if not audio_format:
            raw = to_mp3(raw)
            audio_format = "mp3"

        if len(raw) > MAX_AUDIO_BYTES:
            raise UnsupportedMediaError(
                f"{item.filename} is too large to transcribe."
            )

        transcript = transcribe_bytes(
            client,
            raw,
            audio_format,
        )

        parts.append(
            f"[Media ID: {item.id} | {item.filename}] {transcript}"
        )

    return "\n\n".join(parts)


def _clock(seconds: int) -> str:
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def video_context(report: DailyReport) -> tuple[str, str]:
    """Text digest of processed videos and their speech transcripts."""
    blocks: list[str] = []
    transcripts: list[str] = []

    for item in report.media:
        if (
            item.kind != MediaKind.VIDEO
            or item.processing_status != "done"
        ):
            continue

        analysis = item.analysis or {}
        lines = [
            f"Video media ID {item.id} ({item.filename}):"
        ]

        for obs in analysis.get("observations", []):
            lines.append(
                f"  [{_clock(int(obs['timestamp_sec']))}] "
                f"{obs['observation']}"
            )

        if analysis.get("transcript"):
            lines.append(
                f"  Speech: {analysis['transcript']}"
            )
            transcripts.append(
                f"[Media ID: {item.id} | {item.filename}] "
                f"{analysis['transcript']}"
            )

        blocks.append("\n".join(lines))

    return (
        "\n\n".join(blocks),
        "\n\n".join(transcripts),
    )


def _load_images(report: DailyReport) -> list[dict]:
    images: list[dict] = []

    for photo in report.media:
        if (
            photo.kind != MediaKind.PHOTO
            or len(images) >= MAX_IMAGES
        ):
            continue

        raw = storage.download(photo.object_key)

        if len(raw) > MAX_IMAGE_BYTES:
            logger.warning(
                "Skipping oversized report photo %s",
                photo.filename,
            )
            continue

        encoded = base64.b64encode(raw).decode()

        images.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": (
                        f"data:{photo.content_type};base64,{encoded}"
                    )
                },
            }
        )

    return images


def _load_stage_evidence(
    report: DailyReport,
    project,
) -> tuple[list[dict], set[int]]:
    """
    Load today's photos and project baseline photos.

    Today's media IDs are explicitly labelled for the model.
    Baseline photos are comparison references and are never returned
    as report evidence IDs.
    """
    content: list[dict] = []
    valid_report_media_ids: set[int] = set()
    image_count = 0

    for media in report.media:
        valid_report_media_ids.add(media.id)

        if media.kind == MediaKind.PHOTO:
            if image_count >= MAX_IMAGES:
                continue

            raw = storage.download(media.object_key)

            if len(raw) > MAX_IMAGE_BYTES:
                logger.warning(
                    "Skipping oversized stage-analysis photo %s",
                    media.filename,
                )
                continue

            content.append(
                {
                    "type": "text",
                    "text": (
                        f"Today's report photo. Media ID: {media.id}. "
                        f"Filename: {media.filename}."
                    ),
                }
            )

            content.append(
                {
                    "type": "image_url",
                    "image_url": {
                        "url": (
                            f"data:{media.content_type};base64,"
                            f"{base64.b64encode(raw).decode()}"
                        )
                    },
                }
            )

            image_count += 1

    for baseline in getattr(project, "baseline_photos", []):
        if image_count >= MAX_IMAGES:
            break

        raw = storage.download(baseline.object_key)

        if len(raw) > MAX_IMAGE_BYTES:
            logger.warning(
                "Skipping oversized baseline photo %s",
                baseline.filename,
            )
            continue

        description = getattr(baseline, "description", None)

        content.append(
            {
                "type": "text",
                "text": (
                    "Project baseline photo. This photo represents "
                    "the site's initial/pre-existing condition, not "
                    "today's report evidence. "
                    f"Filename: {baseline.filename}. "
                    f"Description: {description or 'Not provided'}."
                ),
            }
        )

        content.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": (
                        f"data:{baseline.content_type};base64,"
                        f"{base64.b64encode(raw).decode()}"
                    )
                },
            }
        )

        image_count += 1

    return content, valid_report_media_ids


def _stage_plan(project) -> list[dict]:
    stages = sorted(
        getattr(project, "stages", []),
        key=lambda stage: stage.sequence,
    )

    result = []

    for stage in stages:
        result.append(
            {
                "id": stage.id,
                "sequence": stage.sequence,
                "name": stage.name,
                "description": stage.description,
                "activities": stage.activities or [],
                "completion_criteria": (
                    stage.completion_criteria or []
                ),
                "criteria_already_met": (
                    getattr(stage, "criteria_met", None) or []
                ),
                "duration_days": getattr(stage, "duration_days", None),
                "planned_start_date": (
                    stage.planned_start_date.isoformat()
                    if getattr(stage, "planned_start_date", None)
                    else None
                ),
                "planned_end_date": (
                    stage.planned_end_date.isoformat()
                    if getattr(stage, "planned_end_date", None)
                    else None
                ),
                "current_plan_status": stage.status,
            }
        )

    return result


def _previous_report_context(previous_reports: list[DailyReport]) -> str:
    blocks = []

    for previous in previous_reports[:MAX_PREVIOUS_REPORTS]:
        lines = [
            f"Report date: {previous.report_date}",
            f"Written notes: {previous.notes or '(none)'}",
            f"Transcript: {previous.transcript or '(none)'}",
        ]

        if previous.content:
            lines.append(
                "Structured report: "
                + json.dumps(previous.content, ensure_ascii=False)
            )

        for media in previous.media:
            if media.kind == MediaKind.VIDEO:
                analysis = media.analysis or {}

                for observation in analysis.get("observations", []):
                    lines.append(
                        "Previous video observation: "
                        + str(observation.get("observation", ""))
                    )

            elif media.kind == MediaKind.PHOTO:
                lines.append(
                    f"Previous photo available: {media.filename}"
                )

        blocks.append("\n".join(lines))

    return "\n\n--- Previous report ---\n\n".join(blocks)


def _normalise_criteria(
    raw_criteria,
    stage: dict | None,
) -> tuple[list[str], str]:
    """Keep only the stage's real criteria; derive a safe suggested status."""
    if not stage:
        return [], "in_progress"

    criteria = stage.get("completion_criteria") or []
    already_met = set(stage.get("criteria_already_met") or [])
    by_key = {criterion.strip().lower(): criterion for criterion in criteria}

    met: list[str] = []

    for value in raw_criteria if isinstance(raw_criteria, list) else []:
        criterion = by_key.get(str(value).strip().lower())

        if criterion and criterion not in already_met and criterion not in met:
            met.append(criterion)

    all_met = bool(criteria) and all(
        criterion in already_met or criterion in met
        for criterion in criteria
    )

    return met, "completed" if all_met else "in_progress"


def _normalise_activities(raw_activities, stage: dict | None) -> list[str]:
    """Keep only the stage's real activities, spelled as in the plan."""
    if not stage or not isinstance(raw_activities, list):
        return []

    by_key = {
        activity.strip().lower(): activity
        for activity in stage.get("activities") or []
    }
    seen: list[str] = []

    for value in raw_activities:
        activity = by_key.get(str(value).strip().lower())
        if activity and activity not in seen:
            seen.append(activity)

    return seen


def _normalise_assessments(
    raw_assessments: list,
    valid_stage_ids: set[int],
    valid_media_ids: set[int],
    stages_by_id: dict[int, dict] | None = None,
) -> list[dict]:
    """Validate model-generated IDs and normalise assessment fields."""
    results = []
    seen_stage_ids = set()

    for item in raw_assessments:
        if not isinstance(item, dict):
            continue

        try:
            stage_id = int(item.get("stage_id"))
        except (TypeError, ValueError):
            continue

        if stage_id not in valid_stage_ids:
            logger.warning(
                "AI returned unknown project stage ID %s",
                stage_id,
            )
            continue

        if stage_id in seen_stage_ids:
            continue

        try:
            confidence = float(item.get("confidence_score"))
        except (TypeError, ValueError):
            continue

        if not 0.0 <= confidence <= 1.0:
            continue

        observations = item.get("observations", [])
        progress = item.get("progress_observations", [])
        evidence_ids = item.get("evidence_media_ids", [])

        if not isinstance(observations, list):
            observations = []

        if not isinstance(progress, list):
            progress = []

        if not isinstance(evidence_ids, list):
            evidence_ids = []

        criteria_met, suggested_status = _normalise_criteria(
            item.get("criteria_met", []),
            (stages_by_id or {}).get(stage_id),
        )

        clean_evidence_ids = []

        for evidence_id in evidence_ids:
            try:
                evidence_id = int(evidence_id)
            except (TypeError, ValueError):
                continue

            if (
                evidence_id in valid_media_ids
                and evidence_id not in clean_evidence_ids
            ):
                clean_evidence_ids.append(evidence_id)

        results.append(
            {
                "predicted_stage_id": stage_id,
                "confidence_score": confidence,
                "observations": [
                    str(value) for value in observations
                    if value is not None
                ],
                "progress_observations": [
                    str(value) for value in progress
                    if value is not None
                ],
                "evidence_media_ids": clean_evidence_ids,
                "criteria_met": criteria_met,
                "activities_seen": _normalise_activities(
                    item.get("activities_seen", []),
                    (stages_by_id or {}).get(stage_id),
                ),
                "suggested_status": suggested_status,
            }
        )

        seen_stage_ids.add(stage_id)

    return results


def identify_project_stages(
    report: DailyReport,
    project,
    previous_reports: list[DailyReport],
    transcript: str = "",
) -> list[dict]:
    """
    Identify project-specific construction stages from daily evidence.

    This function does not update official ProjectStage status.
    It only returns proposed assessments for PM review.
    """
    stages = _stage_plan(project)

    if not stages:
        logger.info(
            "Project %s has no configured stages. Skipping stage analysis.",
            project.id,
        )
        return []

    client = _client()

    video_text, video_transcript = video_context(report)

    # generate_content() already includes processed video transcripts.
    # Avoid sending the same transcript twice.
    combined_transcript = transcript or video_transcript

    image_content, valid_media_ids = _load_stage_evidence(
        report,
        project,
    )

    stage_ids = {stage["id"] for stage in stages}

    evidence_text = f"""
PROJECT INFORMATION

Project ID: {project.id}
Project name: {project.name}
Project location: {getattr(project, "location", "Not specified")}
Project type: {getattr(project, "project_type", "Not specified")}

PROJECT-SPECIFIC CONSTRUCTION PLAN

{json.dumps(stages, indent=2, ensure_ascii=False)}

TODAY'S REPORT

Date: {report.report_date}
Site executive: {report.author_name}
Weather: {report.weather or "Not recorded"}

Written site notes:
{report.notes or "(No written notes)"}

Audio and video transcripts:
{combined_transcript or "(No transcript available)"}

Timestamped video observations:
{video_text or "(No processed video observations)"}

AVAILABLE DAILY REPORT MEDIA IDS:
{json.dumps(sorted(valid_media_ids))}

PREVIOUS PROJECT REPORTS

{_previous_report_context(previous_reports) or "(No previous reports)"}

Use the attached daily photos and project baseline photos as visual evidence.
Identify only the stages supported by the combined evidence.
"""

    messages = [
        {
            "role": "system",
            "content": STAGE_IDENTIFICATION_PROMPT,
        },
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": evidence_text,
                },
                *image_content,
            ],
        },
    ]

    completion = _chat(
        client,
        response_format={"type": "json_object"},
        messages=messages,
    )

    raw_content = completion.choices[0].message.content or "{}"

    try:
        result = json.loads(raw_content)
    except json.JSONDecodeError:
        logger.exception(
            "AI returned invalid JSON for stage identification."
        )
        raise

    if not isinstance(result, dict):
        raise ValueError(
            "AI stage identification returned an invalid response."
        )

    assessments = result.get("assessments", [])

    if not isinstance(assessments, list):
        raise ValueError(
            "AI stage identification returned an invalid assessments list."
        )

    normalised = _normalise_assessments(
        assessments,
        valid_stage_ids=stage_ids,
        valid_media_ids=valid_media_ids,
        stages_by_id={stage["id"]: stage for stage in stages},
    )

    logger.info(
        "AI identified %s stage assessment(s) for report %s",
        len(normalised),
        report.id,
    )

    return normalised


def generate_content(
    report: DailyReport,
    project_name: str,
) -> tuple[ReportContent, str]:
    client = _client()

    transcript = transcribe_audio(client, report)
    video_text, video_transcript = video_context(report)

    text = (
        f"Project: {project_name}\n"
        f"Date: {report.report_date}\n"
        f"Supervisor: {report.author_name}\n"
        f"Weather: {report.weather or 'not recorded'}\n\n"
        f"Written notes:\n{report.notes or '(none)'}\n\n"
        f"Voice note transcripts:\n{transcript or '(none)'}\n\n"
        f"Video analysis (timestamped observations from sampled frames):\n"
        f"{video_text or '(none)'}\n"
    )

    user_content: list[dict] = [
        {"type": "text", "text": text},
        *_load_images(report),
    ]

    completion = _chat(
        client,
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": SYSTEM_PROMPT,
            },
            {
                "role": "user",
                "content": user_content,
            },
        ],
    )

    raw_content = completion.choices[0].message.content or "{}"

    try:
        data = json.loads(raw_content)
        content = ReportContent.model_validate(data)
    except (json.JSONDecodeError, ValueError):
        logger.exception(
            "AI returned invalid structured report content."
        )
        raise

    combined_transcript = "\n\n".join(
        part
        for part in (transcript, video_transcript)
        if part
    )

    return content, combined_transcript
