import uuid
from datetime import datetime

from pydantic import BaseModel, field_validator

from cobs.schemas.auth import TokenResponse
from cobs.schemas.common import blank_to_none


class MailSettings(BaseModel):
    address: str | None
    host: str | None
    port: int | None
    password_set: bool


class MailSettingsUpdate(BaseModel):
    address: str | None = None
    host: str | None = None
    port: int | None = None
    password: str | None = None

    @field_validator("address", "host", mode="before")
    @classmethod
    def _trim_blank_is_none(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return blank_to_none(value)

    @field_validator("port", mode="before")
    @classmethod
    def _validate_port(cls, value):
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError("Port muss eine ganze Zahl sein")
        if not 1 <= value <= 65535:
            raise ValueError("Port muss zwischen 1 und 65535 liegen")
        return value


class PendingSignupResponse(BaseModel):
    email: str
    expires_at: datetime


class PendingSignupInfo(BaseModel):
    id: uuid.UUID
    username: str
    email: str
    expires_at: datetime

    model_config = {"from_attributes": True}


class ConfirmResponse(TokenResponse):
    tournament_id: uuid.UUID
