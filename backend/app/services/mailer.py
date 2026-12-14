import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from app.config import settings


class MailNotConfigured(RuntimeError):
    pass


def is_configured() -> bool:
    return bool(settings.smtp_host and settings.mail_from)


def send_email(
    *,
    to: list[str],
    subject: str,
    body: str,
    cc: list[str] | None = None,
    reply_to: str | None = None,
    html: str | None = None,
) -> str:
    """Send an email (plain text, plus HTML if given); return its Message-ID."""
    if not is_configured():
        raise MailNotConfigured(
            "Email is not set up. Add SMTP_HOST and MAIL_FROM to .env."
        )

    message = EmailMessage()
    message["From"] = formataddr((settings.mail_from_name, settings.mail_from))
    message["To"] = ", ".join(to)
    if cc:
        message["Cc"] = ", ".join(cc)
    if reply_to:
        # Vendor replies go to the person who placed the order.
        message["Reply-To"] = reply_to
    message["Subject"] = subject
    message_id = make_msgid(domain=settings.mail_from.split("@")[-1])
    message["Message-ID"] = message_id
    message.set_content(body)
    if html:
        message.add_alternative(html, subtype="html")

    context = ssl.create_default_context()

    if settings.smtp_use_ssl:
        server: smtplib.SMTP = smtplib.SMTP_SSL(
            settings.smtp_host, settings.smtp_port, timeout=20, context=context
        )
    else:
        server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)

    with server:
        if settings.smtp_use_tls and not settings.smtp_use_ssl:
            server.starttls(context=context)
        if settings.smtp_username:
            server.login(settings.smtp_username, settings.smtp_password)
        server.send_message(message)

    return message_id
