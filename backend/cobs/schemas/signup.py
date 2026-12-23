import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from cobs.schemas.auth import TokenResponse
from cobs.schemas.common import blank_to_none


class MailSettings(BaseModel):
    host: str | None
    port: int | None
    username: str | None
    password_set: bool


class MailSettingsUpdate(BaseModel):
    host: str | None = None
    port: int | None = Field(default=None, ge=1, le=65535)
    username: str | None = None
    password: str | None = None

    @field_validator("host", "username", mode="before")
    @classmethod
    def _blank_is_none(cls, value):
        return blank_to_none(value)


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
