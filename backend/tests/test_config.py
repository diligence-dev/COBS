from cobs.config import Settings


def test_public_base_url_derived_from_domain():
    assert (
        Settings(domain="cobs.example.com").public_base_url
        == "https://cobs.example.com"
    )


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
