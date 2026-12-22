import uuid

from pydantic import BaseModel

from cobs.models.area import AreaRoleType
from cobs.schemas.common import NewPassword, PersonName, Username


class LoginRequest(BaseModel):
    username: str
    password: str


class RegisterRequest(BaseModel):
    username: Username
    password: NewPassword
    first_name: PersonName
    last_name: PersonName


class AdminSetupRequest(BaseModel):
    """The first admin may set the names later via PUT /auth/profile."""

    username: Username
    password: NewPassword
    first_name: PersonName | None = None
    last_name: PersonName | None = None


class ProfileUpdate(BaseModel):
    first_name: PersonName
    last_name: PersonName


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: uuid.UUID


class AreaRoleInfo(BaseModel):
    area_id: uuid.UUID
    area_name: str
    role: AreaRoleType


class UserResponse(BaseModel):
    id: uuid.UUID
    username: str
    first_name: str | None = None
    last_name: str | None = None
    email: str | None = None
    is_sysadmin: bool
    is_guest: bool = False
    guest_tournament_id: uuid.UUID | None = None
    # Both names set, or a guest (guests are never asked for names).
    profile_complete: bool
    is_staff: bool
    can_create_tournaments: bool
    area_roles: list[AreaRoleInfo]


class ChangePasswordRequest(BaseModel):
    current_password: str | None = None
    new_password: NewPassword


class ImpersonateRequest(BaseModel):
    user_id: uuid.UUID
