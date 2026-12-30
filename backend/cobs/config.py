import os

from pydantic import model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql+asyncpg://drafttool:drafttool@localhost:5432/drafttool"
    jwt_secret: str = "change-me-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 10080  # 7 days
    # Rotating secret_key invalidates pending confirmation links and stored mail passwords.
    secret_key: str = "change-me-secret-key"
    domain: str | None = None
    public_base_url: str | None = None
    confirm_sweep_seconds: int = 60
    upload_dir: str = os.path.join(os.path.dirname(os.path.dirname(__file__)), "uploads")
    max_upload_size: int = 25 * 1024 * 1024  # 25 MB
    max_image_dimension: int = 1200
    # Only these Pillow decoders are exposed to uploads. Everything else (PSD, TIFF,
    # JPEG2000, EPS, ...) is rarely needed and is where most Pillow CVEs live.
    # Multi-picture JPEGs (MPO, written by many phone cameras) go through the JPEG
    # decoder, so they need no entry of their own.
    allowed_image_formats: list[str] = ["JPEG", "PNG", "WEBP"]
    log_level: str = "INFO"
    # Set in local development only: the API root then redirects to the frontend.
    dev_frontend_url: str | None = None

    model_config = {"env_prefix": "COBS_"}

    @model_validator(mode="after")
    def derive_public_base_url(self) -> "Settings":
        if self.public_base_url is None:
            self.public_base_url = (
                f"https://{self.domain}" if self.domain else "http://localhost:3000"
            )
        return self


# Values from the examples and the defaults: public, so worthless as a key.
PLACEHOLDER_SECRET_KEYS = frozenset({
    "change-me-secret-key",
    "change-me-random-secret-at-least-32-chars",
})


def check_secret_key(current: Settings) -> None:
    """Refuse to serve a real domain with a key anybody can read in the repo:
    it signs confirmation links and encrypts the stored mail passwords."""
    if current.domain and current.secret_key in PLACEHOLDER_SECRET_KEYS:
        raise RuntimeError(
            "COBS_SECRET_KEY is still a placeholder; set a random value before serving "
            f"{current.domain}"
        )


settings = Settings()
