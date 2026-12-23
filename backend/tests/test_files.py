"""Download headers for any file name."""

import pytest

from app.api.files import content_disposition


@pytest.mark.parametrize(
    ("name", "fallback"),
    [
        ("site.jpg", 'filename="site.jpg"'),
        ("Café plan.pdf", 'filename="Cafe plan.pdf"'),
        ("අඩිතාලම.jpg", 'filename="file.jpg"'),
        ('a"b\\c.png', 'filename="abc.png"'),
        ("", 'filename="file"'),
    ],
)
def test_ascii_fallback(name, fallback):
    header = content_disposition("inline", name)
    assert fallback in header
    header.encode("latin-1")  # must never raise


def test_utf8_name_and_no_header_injection():
    header = content_disposition("attachment", "ගාල්ල\r\nSet-Cookie: x=1.pdf")
    assert header.startswith("attachment; ")
    assert "\r" not in header and "\n" not in header
    assert "filename*=UTF-8''%E0%B6%9C" in header
