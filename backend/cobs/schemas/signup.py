import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, field_validator

from cobs.schemas.auth import TokenResponse


class SignupSettings(BaseModel):
    enabled: bool
    mail_address: str | None
    mail_host: str | None
    mail_port: int | None
    password_set: bool
    confirm_expiry_hours: int
    capacity: int | None
    payment_deadline_hours: int | None
    last_chance_hours: int
    subject: str
    body: str


class SignupSettingsUpdate(BaseModel):
    enabled: bool
    mail_address: str | None = None
    mail_host: str | None = None
    mail_port: int | None = None
    password: str | None = None
    confirm_expiry_hours: Annotated[int, Field(ge=1, le=720)] | None = None
    capacity: Annotated[int, Field(ge=1)] | None = None
    payment_deadline_hours: Annotated[int, Field(ge=1)] | None = None
    last_chance_hours: Annotated[int, Field(ge=1)] | None = None
    subject: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None
    ) = None
    body: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=10000)]
        | None
    ) = None

    @field_validator("mail_address", "mail_host", mode="before")
    @classmethod
    def _trim_blank_is_none(cls, value):
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("mail_port", mode="before")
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
    expires_at: datetime | None


class PendingSignupInfo(BaseModel):
    id: uuid.UUID
    username: str
    email: str
    expires_at: datetime

    model_config = {"from_attributes": True}


class JoinTokenResponse(TokenResponse):
    tournament_id: uuid.UUID
    completion_mail_sent: bool = False


class JoinDoneResponse(BaseModel):
    tournament_id: uuid.UUID
    completion_mail_sent: bool = False


class JoinByCodeResponse(JoinDoneResponse):
    ok: bool = True


class ConfirmResponse(TokenResponse):
    tournament_id: uuid.UUID
    email: str
    completion_mail_sent: bool = False
