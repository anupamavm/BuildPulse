"""Responses that send stored files (photos, videos, PDFs) to the browser."""

import unicodedata
from urllib.parse import quote

from starlette.responses import Response

# Uploaded files are served from the app's own address. These headers stop
# a browser from ever treating one as a web page that runs scripts.
UPLOAD_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
}


def content_disposition(disposition: str, filename: str) -> str:
    """A Content-Disposition header that works for any file name.

    HTTP headers only carry Latin-1, so names in Sinhala, Tamil or with
    emoji would crash the response. Browsers use the UTF-8 filename*; the
    plain filename is an ASCII fallback for old clients.
    """
    name = filename.replace("\r", "").replace("\n", "").strip() or "file"

    def to_ascii(text: str) -> str:
        return (
            unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
            .replace('"', "").replace("\\", "").strip()
        )

    stem, dot, extension = name.rpartition(".")
    if not dot:
        stem, extension = name, ""
    ascii_name = (to_ascii(stem) or "file") + (f".{to_ascii(extension)}" if to_ascii(extension) else "")
    return f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name, safe='')}"


def file_response(
    data: bytes,
    *,
    media_type: str,
    filename: str,
    disposition: str = "inline",
    uploaded: bool = True,
) -> Response:
    headers = {"Content-Disposition": content_disposition(disposition, filename)}
    if uploaded:
        headers.update(UPLOAD_HEADERS)
    return Response(content=data, media_type=media_type, headers=headers)
