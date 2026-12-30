import pytest

from cobs.config import Settings


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    monkeypatch.delenv("COBS_DOMAIN", raising=False)
    monkeypatch.delenv("COBS_PUBLIC_BASE_URL", raising=False)


def test_public_base_url_derived_from_domain():
    assert (
        Settings(domain="cobs.example.com").public_base_url
        == "https://cobs.example.com"
    )


def test_public_base_url_derived_from_env_domain(monkeypatch):
    monkeypatch.setenv("COBS_DOMAIN", "env.example.com")
    assert Settings().public_base_url == "https://env.example.com"


def test_public_base_url_defaults_to_localhost():
    assert Settings().public_base_url == "http://localhost:3000"


def test_public_base_url_explicit_override_wins():
    assert (
        Settings(
            domain="cobs.example.com",
            public_base_url="http://localhost:3001",
        ).public_base_url
        == "http://localhost:3001"
    )


def test_placeholder_secret_key_is_refused_for_a_real_domain():
    import pytest

    from cobs.config import Settings, check_secret_key

    check_secret_key(Settings(secret_key="change-me-secret-key"))  # local: no domain
    check_secret_key(Settings(secret_key="a-real-random-value", domain="cobs.example.org"))
    for placeholder in ("change-me-secret-key", "change-me-random-secret-at-least-32-chars"):
        with pytest.raises(RuntimeError, match="COBS_SECRET_KEY"):
            check_secret_key(Settings(secret_key=placeholder, domain="cobs.example.org"))
