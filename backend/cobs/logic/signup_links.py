import base64
import hashlib
import hmac
import re
import uuid
from datetime import datetime, timezone

from cobs.config import settings
from cobs.models.pending import PendingSignup


def normalize_email(value: str) -> str:
    return value.strip().lower()


_MAIL_ADDRESS = re.compile(r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$")
MAX_MAIL_ADDRESS_LENGTH = 254


def is_mail_address(value: str) -> bool:
    """Exactly one plausible address: no list, no display name, no whitespace."""
    return len(value) <= MAX_MAIL_ADDRESS_LENGTH and bool(_MAIL_ADDRESS.match(value))


def signup_token(pending_id: uuid.UUID, email: str) -> str:
    message = f"{pending_id}:{normalize_email(email)}".encode()
    # Read settings.secret_key at call time so tests can rotate it.
    mac = hmac.new(settings.secret_key.encode(), message, hashlib.sha256).digest()
    return f"{pending_id}.{base64.urlsafe_b64encode(mac).decode()}"


def pending_id_from_token(token: str) -> uuid.UUID | None:
    # The MAC is verified by token_matches against the loaded row, not here.
    id_part = token.split(".", 1)[0]
    try:
        return uuid.UUID(id_part)
    except ValueError:
        return None


def token_matches(token: str, pending: PendingSignup) -> bool:
    # Bytes: compare_digest refuses text with non-ASCII characters.
    return hmac.compare_digest(
        token.encode(), signup_token(pending.id, pending.email).encode()
    )


def is_expired(expires_at: datetime) -> bool:
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at <= datetime.now(timezone.utc)
