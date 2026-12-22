import pytest

from cobs.logic.secrets import decrypt_secret, encrypt_secret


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
