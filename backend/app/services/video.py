import base64
import json
import logging
import math
import subprocess
import tempfile
from pathlib import Path

from app.database import SessionLocal
from app.models.report import MediaFile, MediaKind
from app.services import ai, storage

logger = logging.getLogger(__name__)

FRAME_EVERY_SEC = 15
MAX_FRAMES = 12
MAX_AUDIO_BYTES = ai.MAX_AUDIO_BYTES
FFMPEG_TIMEOUT = 120


class VideoError(Exception):
    pass


def _run(args: list[str]) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            args, capture_output=True, timeout=FFMPEG_TIMEOUT, check=False
        )
    except subprocess.TimeoutExpired:
        raise VideoError("Video processing timed out.")


def _probe(path: Path) -> tuple[float, bool]:
    result = _run(
        [
            "ffprobe", "-v", "error", "-show_entries",
            "format=duration:stream=codec_type", "-of", "json", str(path),
        ]
    )

    if result.returncode != 0:
        raise VideoError("Could not read this video file.")

    info = json.loads(result.stdout or "{}")
    try:
        duration = float(info.get("format", {}).get("duration") or 0)
    except ValueError:
        duration = 0.0
    has_audio = any(s.get("codec_type") == "audio" for s in info.get("streams", []))

    if duration <= 0:
        # Browser-recorded WebM has no duration header; decode to measure it.
        decoded = _run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "null", "-", "-progress", "pipe:1"])
        for line in decoded.stdout.decode(errors="ignore").splitlines():
            if line.startswith("out_time_us=") and line.split("=")[1].strip().isdigit():
                duration = int(line.split("=")[1]) / 1_000_000

    if duration <= 0:
        raise VideoError("Could not determine the video length.")

    return duration, has_audio


def _extract_frames(path: Path, duration: float, out_dir: Path) -> list[tuple[int, bytes]]:
    count = min(MAX_FRAMES, max(1, math.ceil(duration / FRAME_EVERY_SEC)))
    frames: list[tuple[int, bytes]] = []

    for index in range(count):
        second = (index + 0.5) * duration / count
        target = out_dir / f"frame_{index:02d}.jpg"
        result = _run(
            [
                "ffmpeg", "-y", "-v", "error", "-ss", f"{second:.2f}", "-i", str(path),
                "-frames:v", "1", "-vf", "scale='min(1024,iw)':-2", "-q:v", "4", str(target),
            ]
        )

        if result.returncode == 0 and target.exists():
            frames.append((int(second), target.read_bytes()))

    if not frames:
        raise VideoError("No frames could be extracted from this video.")

    return frames


def _extract_audio(path: Path, out_dir: Path) -> bytes:
    target = out_dir / "audio.mp3"
    result = _run(
        [
            "ffmpeg", "-y", "-v", "error", "-i", str(path), "-vn",
            "-ac", "1", "-ar", "16000", "-b:a", "32k", str(target),
        ]
    )

    if result.returncode != 0 or not target.exists():
        raise VideoError("Could not extract the audio track.")

    return target.read_bytes()


def _describe_frames(client, frames: list[tuple[int, bytes]]) -> list[dict]:
    content: list[dict] = [
        {
            "type": "text",
            "text": (
                "These are frames sampled from a construction site video, each preceded by "
                "its timestamp in seconds. For every frame, write one short factual "
                "observation about visible work, crews, equipment, materials, progress or "
                "safety issues. Do not guess what is not visible. Return JSON: "
                '{"observations": [{"timestamp_sec": int, "observation": str}]}'
            ),
        }
    ]

    for second, data in frames:
        content.append({"type": "text", "text": f"Frame at {second}s:"})
        content.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": f"data:image/jpeg;base64,{base64.b64encode(data).decode()}"
                },
            }
        )

    completion = ai._chat(
        client,
        response_format={"type": "json_object"},
        messages=[{"role": "user", "content": content}],
    )
    data = json.loads(completion.choices[0].message.content or "{}")

    return [
        {"timestamp_sec": int(o["timestamp_sec"]), "observation": str(o["observation"])}
        for o in data.get("observations", [])
        if "timestamp_sec" in o and "observation" in o
    ]


def analyze_video(raw: bytes, filename: str) -> dict:
    client = ai._client()

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        source = work / "input"
        source.write_bytes(raw)

        duration, has_audio = _probe(source)
        frames = _extract_frames(source, duration, work)
        observations = _describe_frames(client, frames)

        transcript = ""

        if has_audio:
            audio = _extract_audio(source, work)

            if len(audio) <= MAX_AUDIO_BYTES:
                transcript = ai.transcribe_bytes(client, audio, "mp3")
            else:
                logger.warning("Audio of %s too long to transcribe", filename)

    return {
        "duration_sec": round(duration),
        "frame_count": len(frames),
        "has_audio": has_audio,
        "transcript": transcript,
        "observations": observations,
    }


def _friendly_error(exc: Exception) -> str:
    if isinstance(exc, (VideoError, ai.AIConfigError)):
        return str(exc)

    if getattr(exc, "status_code", None) in (429, 500, 502, 503, 504):
        return "The AI service is busy. Retry processing in a minute."

    return "Video analysis failed. Retry processing."


def process_video(media_id: int) -> None:
    """Background job: extract frames and audio, then analyse them."""
    with SessionLocal() as db:
        media = db.get(MediaFile, media_id)

        if not media or media.kind != MediaKind.VIDEO:
            return

        media.processing_status = "processing"
        media.processing_error = None
        db.commit()

        try:
            analysis = analyze_video(storage.download(media.object_key), media.filename)
            media.analysis = analysis
            media.processing_status = "done"
        except Exception as exc:
            logger.exception("Video processing failed for media %s", media_id)
            media.processing_status = "failed"
            media.processing_error = _friendly_error(exc)

        db.commit()
