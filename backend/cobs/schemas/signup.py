import uuid
from datetime import datetime

from pydantic import BaseModel

from cobs.schemas.auth import TokenResponse


class PendingSignupResponse(BaseModel):
    email: str
    expires_at: datetime


class PendingSignupInfo(BaseModel):
    id: uuid.UUID
    username: str
    email: str
    expires_at: datetime


class ConfirmResponse(TokenResponse):
    tournament_id: uuid.UUID
