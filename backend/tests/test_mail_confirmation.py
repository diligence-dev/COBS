import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from cobs.logic.secrets import decrypt_secret, encrypt_secret
from cobs.models.tournament import Tournament
from cobs.routes.tournaments import validate_new_account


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


async def test_validate_new_account_rules(db_session):
    await validate_new_account(db_session, "Anna", "12345678", "A", "B")
    with pytest.raises(HTTPException) as short:
        await validate_new_account(db_session, "Anna", "1234567", "A", "B")
    assert short.value.status_code == 422
    assert short.value.detail == "password: mindestens 8 Zeichen"
    with pytest.raises(HTTPException) as missing:
        await validate_new_account(db_session, "Anna", "12345678", "A", None)
    assert missing.value.detail == "last_name: Field required"


async def test_send_confirmation_passes_settings(monkeypatch):
    from cobs.logic import mail

    sent = {}

    async def fake_send(account, message):
        sent["account"], sent["message"] = account, message

    monkeypatch.setattr(mail, "_send", fake_send)   # function under test calls it
    tournament = Tournament(name="T", join_code="AAAA1111", area_id=uuid.uuid4(),
                            mail_host="smtp.example.com", mail_port=465,
                            mail_username="username@example.com", mail_password_enc=encrypt_secret("pw"))
    await mail.send_confirmation(tournament, to="anna@example.com", username="Anna",
                                 token="abc.def", expires_at=datetime.now(timezone.utc) + timedelta(hours=48))
    assert sent["account"].host == "smtp.example.com" and sent["account"].password == "pw"
    assert sent["message"].to == "anna@example.com"
    assert "Anmeldung bestätigen" in sent["message"].text or "bestätige" in sent["message"].text
    assert mail.confirm_url("abc.def").startswith("http")
