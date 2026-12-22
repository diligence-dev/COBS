import base64
import hashlib
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from cobs.config import settings

_NONCE_BYTES = 12


def _key() -> bytes:
    # Read settings.secret_key at call time so tests can rotate it.
    return hashlib.sha256(settings.secret_key.encode()).digest()


def encrypt_secret(plain: str) -> str:
    nonce = os.urandom(_NONCE_BYTES)
    ciphertext = AESGCM(_key()).encrypt(nonce, plain.encode(), None)
    return base64.urlsafe_b64encode(nonce + ciphertext).decode()


def decrypt_secret(value: str) -> str:
    try:
        blob = base64.urlsafe_b64decode(value.encode())
        plain = AESGCM(_key()).decrypt(blob[:_NONCE_BYTES], blob[_NONCE_BYTES:], None)
    except (ValueError, InvalidTag) as exc:
        raise ValueError("invalid encrypted secret") from exc
    return plain.decode()
