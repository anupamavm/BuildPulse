import logging
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from app.config import settings

logger = logging.getLogger(__name__)

ALGORITHM = "HS256"

# HS256 needs a key of at least 32 bytes to be as strong as the hash.
MIN_SECRET_BYTES = 32

if settings.jwt_secret:
    _SECRET = settings.jwt_secret
    if len(_SECRET.encode()) < MIN_SECRET_BYTES:
        logger.warning(
            "JWT_SECRET is shorter than %s bytes, so session tokens are easier "
            "to forge. Set a long random value, e.g. the output of: "
            "python -c \"import secrets; print(secrets.token_urlsafe(48))\"",
            MIN_SECRET_BYTES,
        )
else:
    _SECRET = secrets.token_urlsafe(48)
    logger.warning(
        "JWT_SECRET is not set; using a random secret. Everyone is signed "
        "out whenever the API restarts. Set JWT_SECRET in .env."
    )


def hash_password(password: str) -> str:
    # bcrypt only uses the first 72 bytes.
    return bcrypt.hashpw(password.encode()[:72], bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode()[:72], password_hash.encode())
    except ValueError:
        return False


def create_access_token(user_id: int, token_version: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "ver": token_version,
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
    }
    return jwt.encode(payload, _SECRET, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, _SECRET, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
