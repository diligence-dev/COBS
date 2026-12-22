from datetime import datetime

from pydantic import BaseModel


class PendingSignupResponse(BaseModel):
    email: str
    expires_at: datetime
