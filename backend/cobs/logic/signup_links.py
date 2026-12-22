import base64
import hashlib
import hmac
import uuid
from datetime import datetime, timezone

from cobs.config import settings
from cobs.models.pending import PendingSignup


def normalize_email(value: str) -> str:
    return value.strip().lower()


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
    return hmac.compare_digest(token, signup_token(pending.id, pending.email))


def is_expired(expires_at: datetime) -> bool:
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at <= datetime.now(timezone.utc)
