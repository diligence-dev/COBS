import uuid

from pydantic import BaseModel, field_validator

from cobs.models.tournament import TournamentStatus
from cobs.schemas.common import PersonName, Username, blank_to_none
from cobs.schemas.tournament import AnswersBody, SignupQuestionResponse


class JoinLinkGuest(BaseModel):
    tournament_player_id: uuid.UUID
    username: str


class JoinLinkInfo(BaseModel):
    tournament_id: uuid.UUID
    tournament_name: str
    status: TournamentStatus
    is_casual: bool
    registration_open: bool
    guests: list[JoinLinkGuest]
    signup_questions: list[SignupQuestionResponse]
    email_required: bool
    capacity: int | None


class GuestJoinRequest(AnswersBody):
    username: Username


class AccountJoinRequest(AnswersBody):
    username: str
    password: str
    # Required only when the account is new; ignored for existing accounts.
    first_name: PersonName | None = None
    last_name: PersonName | None = None
    email: str | None = None

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def _blank_name_is_none(cls, value):
        # An empty form field must never lock out an existing account.
        return blank_to_none(value)


class LoggedInJoinRequest(AnswersBody):
    email: str | None = None


class JoinLinkToken(BaseModel):
    join_token: str
