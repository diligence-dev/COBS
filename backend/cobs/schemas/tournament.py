import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

from cobs.models.tournament import TournamentStatus
from cobs.schemas.common import PersonName, TournamentName, blank_to_none

MaxRounds = Annotated[int, Field(ge=1, le=10)]
# Either language may be empty; the frontend falls back to the other one.
SignupQuestionText = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=200)
]
SignupQuestionKind = Literal["text", "email", "checkboxes"]


class TournamentCreate(BaseModel):
    name: TournamentName
    max_rounds: MaxRounds = 3
    cube_ids: list[uuid.UUID] = []
    is_casual: bool = False
    # Omitted: sysadmins get the default area, others their only area with a role.
    area_id: uuid.UUID | None = None


class TournamentUpdate(BaseModel):
    name: TournamentName | None = None
    status: TournamentStatus | None = None
    max_rounds: MaxRounds | None = None
    # Moving a tournament to another area: sysadmins only.
    area_id: uuid.UUID | None = None
    require_email: bool | None = None
    confirm_expiry_hours: Annotated[int, Field(ge=1, le=720)] | None = None
    capacity: Annotated[int, Field(ge=1)] | None = None

    @field_validator(
        "name", "status", "max_rounds", "area_id", "require_email", "confirm_expiry_hours"
    )
    @classmethod
    def _not_null(cls, value):
        # Omitting a field leaves it unchanged; an explicit null would write NULL
        # into a required column, so reject it. (Defaults are not validated.)
        if value is None:
            raise ValueError("darf nicht leer sein")
        return value


class TournamentResponse(BaseModel):
    id: uuid.UUID
    name: str
    status: TournamentStatus
    join_code: str
    max_rounds: int
    is_test: bool = False
    is_casual: bool = False
    seed: int | None = None
    player_count: int = 0
    cube_count: int = 0
    area_id: uuid.UUID
    area_name: str
    require_email: bool
    confirm_expiry_hours: int
    capacity: int | None

    model_config = {"from_attributes": True}


class WaitlistEntry(BaseModel):
    id: uuid.UUID
    username: str
    email: str
    position: int
    created_at: datetime


class PaymentSettings(BaseModel):
    enabled: bool
    deadline_days: int | None
    info_de: str | None
    info_en: str | None


class PaymentSettingsUpdate(BaseModel):
    enabled: bool
    deadline_days: Annotated[int, Field(ge=1)] | None
    info_de: str | None
    info_en: str | None

    @field_validator("info_de", "info_en", mode="before")
    @classmethod
    def _blank_info_is_none(cls, value):
        return blank_to_none(value)


class PaymentStatusEntry(BaseModel):
    tp_id: uuid.UUID
    username: str
    paid: bool
    confirmed_at: datetime | None
    overdue: bool


class PaidUpdate(BaseModel):
    paid: bool


class TournamentDetailResponse(TournamentResponse):
    players: list["TournamentPlayerResponse"] = []
    cubes: list["TournamentCubeResponse"] = []
    signup_questions: list["SignupQuestionResponse"] = []


class TournamentPlayerResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    username: str
    match_points: int
    game_wins: int
    game_losses: int
    dropped: bool
    is_guest: bool = False

    model_config = {"from_attributes": True}


class TournamentCubeResponse(BaseModel):
    id: uuid.UUID
    cube_id: uuid.UUID
    cube_name: str
    cube_description: str
    cube_notes: str = ""
    cube_image_url: str | None
    cube_artist: str | None = None
    max_players: int | None

    model_config = {"from_attributes": True}


class SignupAnswerInput(BaseModel):
    question_id: uuid.UUID
    text: str


class AnswersBody(BaseModel):
    answers: list[SignupAnswerInput] = []


class JoinAccount(BaseModel):
    """The account fields of a join, checked before the signup questions."""

    join_code: str
    username: str
    password: str
    # Required only when the account is new; ignored for existing accounts.
    first_name: PersonName | None = None
    last_name: PersonName | None = None

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def _blank_name_is_none(cls, value):
        # An empty form field must never lock out an existing account.
        return blank_to_none(value)


class JoinCheckRequest(JoinAccount):
    """What the join form sends to have its password checked early."""


class JoinTournamentRequest(JoinAccount):
    answers: list[SignupAnswerInput] = []
    email: str | None = None


class JoinByCodeRequest(AnswersBody):
    join_code: str
    email: str | None = None


class SignupQuestionOption(BaseModel):
    de: str
    en: str


class SignupQuestionInput(BaseModel):
    kind: SignupQuestionKind = "text"
    text_de: SignupQuestionText
    text_en: SignupQuestionText
    help_de: str = ""
    help_en: str = ""
    required: bool = True
    options: list[SignupQuestionOption] = []


class SignupQuestionResponse(BaseModel):
    id: uuid.UUID
    kind: SignupQuestionKind
    text_de: str
    text_en: str
    help_de: str
    help_en: str
    required: bool
    options: list[SignupQuestionOption]

    model_config = {"from_attributes": True}


class SignupQuestionsUpdate(BaseModel):
    questions: list[SignupQuestionInput]


class JoinQuestions(BaseModel):
    questions: list[SignupQuestionResponse]
    email_required: bool


class SignupAnswerResponse(BaseModel):
    question_id: uuid.UUID
    question_de: str
    question_en: str
    text: str


class PlayerSignupAnswers(BaseModel):
    tournament_player_id: uuid.UUID
    username: str
    answers: list[SignupAnswerResponse]
