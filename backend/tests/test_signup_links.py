import uuid
from datetime import datetime, timedelta, timezone

from cobs.logic.signup_links import (
    is_expired,
    normalize_email,
    pending_id_from_token,
    signup_token,
)


def test_same_address_same_token():
    pid = uuid.uuid4()
    assert signup_token(pid, "a@example.com") == signup_token(pid, "a@example.com")


def test_changed_address_new_token():
    pid = uuid.uuid4()
    assert signup_token(pid, "a@example.com") != signup_token(pid, "b@example.com")


def test_token_roundtrip():
    pid = uuid.uuid4()
    token = signup_token(pid, "a@example.com")
    assert pending_id_from_token(token) == pid
    assert pending_id_from_token("nonsense") is None
    assert pending_id_from_token(f"{pid}.AAAA") == pid  # id parses, MAC decides


def test_normalize_email():
    assert normalize_email("  Anna@Example.COM ") == "anna@example.com"


def test_is_expired_handles_naive_and_aware():
    past = datetime.now(timezone.utc) - timedelta(minutes=1)
    future = datetime.now(timezone.utc) + timedelta(minutes=1)
    assert is_expired(past) and is_expired(past.replace(tzinfo=None))
    assert not is_expired(future) and not is_expired(future.replace(tzinfo=None))
