import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from cobs.models.tournament import TournamentStatus
from cobs.schemas.common import PersonName, TournamentName, blank_to_none

MaxRounds = Annotated[int, Field(ge=1, le=10)]
# Either language may be empty; the frontend falls back to the other one.
SignupQuestionText = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=200)
]
SignupQuestionHelp = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=2000)
]
SignupQuestionKind = Literal["text", "email", "checkboxes"]
MAX_SIGNUP_QUESTIONS = 50
MAX_SIGNUP_OPTIONS = 50
MAX_SIGNUP_ANSWERS = 50
MAX_SIGNUP_ANSWER_LENGTH = 2000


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
    signup_flow_enabled: bool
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
    # Text and email answers; ignored for checkbox questions.
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=MAX_SIGNUP_ANSWER_LENGTH)
    ] = ""
    # Checkbox answers: indexes into the question's options.
    options: Annotated[list[int], Field(max_length=MAX_SIGNUP_OPTIONS)] | None = None


SignupAnswers = Annotated[
    list[SignupAnswerInput], Field(max_length=MAX_SIGNUP_ANSWERS)
]


class AnswersBody(BaseModel):
    answers: SignupAnswers = []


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
    answers: SignupAnswers = []
    email: str | None = None


class JoinByCodeRequest(AnswersBody):
    join_code: str
    email: str | None = None


class JoinCheckResponse(BaseModel):
    """A join would succeed; True if the user already is a player."""

    already_joined: bool


class SignupQuestionOption(BaseModel):
    de: str
    en: str


class SignupQuestionOptionInput(BaseModel):
    """An option as the admin sends it; SignupQuestionOption stays lenient for reads."""

    # Blank options are checked by the question: only checkbox questions keep them.
    de: SignupQuestionText = ""
    en: SignupQuestionText = ""

    @property
    def label(self) -> str:
        # The stored answer text of a checkbox option.
        return self.en or self.de


class SignupQuestionInput(BaseModel):
    # Set for a question that already exists; it keeps its id and answers.
    id: uuid.UUID | None = None
    kind: SignupQuestionKind = "text"
    text_de: SignupQuestionText
    text_en: SignupQuestionText
    help_de: SignupQuestionHelp = ""
    help_en: SignupQuestionHelp = ""
    required: bool = True
    options: Annotated[
        list[SignupQuestionOptionInput], Field(max_length=MAX_SIGNUP_OPTIONS)
    ] = []

    @model_validator(mode="after")
    def answerable(self) -> "SignupQuestionInput":
        # A question nobody can answer would block every signup.
        if not self.text_de and not self.text_en:
            raise ValueError("Frage braucht einen Text")
        if self.kind != "checkboxes":
            self.options = []
            return self
        if not self.options:
            raise ValueError("Auswahlfrage braucht mindestens eine Option")
        if any(not option.label for option in self.options):
            raise ValueError("Option braucht einen Text")
        labels = [option.label for option in self.options]
        if len(labels) != len(set(labels)):
            raise ValueError("Optionen müssen sich unterscheiden")
        return self


class SignupQuestionResponse(BaseModel):
    id: uuid.UUID
    system_key: str | None = None
    kind: SignupQuestionKind
    text_de: str
    text_en: str
    help_de: str
    help_en: str
    required: bool
    options: list[SignupQuestionOption]

    model_config = {"from_attributes": True}


class SignupQuestionsUpdate(BaseModel):
    questions: Annotated[
        list[SignupQuestionInput], Field(max_length=MAX_SIGNUP_QUESTIONS)
    ]
    # Questions left out that already have answers are only deleted when this is set.
    delete_answered: bool = False

    @model_validator(mode="after")
    def no_duplicate_ids(self) -> "SignupQuestionsUpdate":
        ids = [question.id for question in self.questions if question.id is not None]
        if len(ids) != len(set(ids)):
            raise ValueError("Frage doppelt gesendet")
        return self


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
