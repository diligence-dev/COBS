import uuid
from datetime import datetime, timezone

import pytest

from cobs.logic.secrets import decrypt_secret, encrypt_secret


async def test_pending_signup_columns(db_session):
    from cobs.models.pending import PendingSignup

    tid, uid = uuid.uuid4(), uuid.uuid4()
    row = PendingSignup(
        tournament_id=tid,
        user_id=uid,
        username="Anna",
        username_key="anna",
        password_hash="x",
        email="anna@example.com",
        answers=[],
        expires_at=datetime.now(timezone.utc),
    )
    db_session.add(row)
    await db_session.flush()
    assert row.id is not None and row.created_at is not None


def test_tournament_mail_column_defaults():
    from cobs.models.tournament import Tournament

    t = Tournament.__table__.c
    assert t.require_email.default.arg is False
    assert t.confirm_expiry_hours.default.arg == 48
    assert Tournament(name="X", join_code="ABCD1234").mail_configured is False
    assert Tournament(name="X", join_code="ABCD1234", mail_host="smtp.example.com").mail_configured


def test_secret_roundtrip_is_not_plaintext(monkeypatch):
    from cobs.config import settings

    monkeypatch.setattr(settings, "secret_key", "test-key")
    secret = "app-password-123"
    value = encrypt_secret(secret)
    assert secret not in value
    assert decrypt_secret(value) == secret
    assert encrypt_secret(secret) != value  # fresh nonce each time


def test_tampered_secret_raises(monkeypatch):
    from cobs.config import settings

    monkeypatch.setattr(settings, "secret_key", "test-key")
    value = encrypt_secret("x")
    with pytest.raises(ValueError):
        decrypt_secret(value[:-4] + "AAAA")
