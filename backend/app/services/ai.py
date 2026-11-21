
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

    # Primary: Groq Whisper
    try:
        logger.info("Transcribing audio with Groq Whisper.")

        return _groq_transcribe(raw, audio_format)

    except Exception:
        logger.exception(
            "Groq Whisper transcription failed. Trying Gemini."
        )

    # Fallback: Gemini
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

        parts.append(f"[{item.filename}] {transcript}")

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
        lines = [f"Video {item.filename}:"]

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
                f"[{item.filename}] {analysis['transcript']}"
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
