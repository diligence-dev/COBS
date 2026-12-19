import enum
import uuid

import sqlalchemy as sa
from sqlalchemy import JSON, Boolean, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from cobs.models.base import Base, TimestampMixin, new_join_token


class TournamentStatus(str, enum.Enum):
    SETUP = "SETUP"
    VOTING = "VOTING"
    DRAFTING = "DRAFTING"
    FINISHED = "FINISHED"


class Tournament(TimestampMixin, Base):
    __tablename__ = "tournaments"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[TournamentStatus] = mapped_column(
        Enum(TournamentStatus), default=TournamentStatus.SETUP
    )
    join_code: Mapped[str] = mapped_column(String(8), unique=True, index=True)
    max_rounds: Mapped[int] = mapped_column(Integer, default=3)
    is_test: Mapped[bool] = mapped_column(Boolean, default=False)
    seed: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_casual: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=sa.false()
    )
    join_token: Mapped[str] = mapped_column(
        String(32), unique=True, index=True, default=new_join_token
    )
    # NULL = the shared optimizer defaults
    optimizer_config: Mapped[dict | None] = mapped_column(
        JSON(none_as_null=True), nullable=True, default=None
    )
    area_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("areas.id", ondelete="RESTRICT"), nullable=False, index=True
    )

    area: Mapped["Area"] = relationship()
    team_members: Mapped[list["TournamentTeamMember"]] = relationship(
        back_populates="tournament", cascade="all, delete-orphan"
    )

    tournament_cubes: Mapped[list["TournamentCube"]] = relationship(
        back_populates="tournament", cascade="all, delete-orphan"
    )
    players: Mapped[list["TournamentPlayer"]] = relationship(
        back_populates="tournament", cascade="all, delete-orphan"
    )
    signup_questions: Mapped[list["SignupQuestion"]] = relationship(
        back_populates="tournament",
        cascade="all, delete-orphan",
        order_by="SignupQuestion.position",
    )

    @property
    def photos_required(self) -> bool:
        return not self.is_casual


class TournamentPlayer(TimestampMixin, Base):
    __tablename__ = "tournament_players"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tournament_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE")
    )
    match_points: Mapped[int] = mapped_column(Integer, default=0)
    game_wins: Mapped[int] = mapped_column(Integer, default=0)
    game_losses: Mapped[int] = mapped_column(Integer, default=0)
    dropped: Mapped[bool] = mapped_column(Boolean, default=False)

    tournament: Mapped["Tournament"] = relationship(back_populates="players")
    user: Mapped["User"] = relationship(back_populates="tournament_players")
    votes: Mapped[list["CubeVote"]] = relationship(
        back_populates="tournament_player", cascade="all, delete-orphan"
    )

    __table_args__ = (
        UniqueConstraint("tournament_id", "user_id", name="uq_tournament_user"),
    )


class TournamentTeamMember(TimestampMixin, Base):
    """A user who runs one tournament (its team)."""

    __tablename__ = "tournament_team_members"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tournament_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )

    tournament: Mapped["Tournament"] = relationship(back_populates="team_members")
    user: Mapped["User"] = relationship()

    __table_args__ = (
        UniqueConstraint("tournament_id", "user_id", name="uq_tournament_team_user"),
    )


class SignupQuestion(Base):
    """A question a player answers when signing up."""

    __tablename__ = "tournament_signup_questions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    tournament_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournaments.id", ondelete="CASCADE")
    )
    position: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(20), default="text")
    text_de: Mapped[str] = mapped_column(String(200))
    text_en: Mapped[str] = mapped_column(String(200))
    help_de: Mapped[str] = mapped_column(Text, default="")
    help_en: Mapped[str] = mapped_column(Text, default="")
    required: Mapped[bool] = mapped_column(Boolean, default=True)
    # [{"de": ..., "en": ...}]; only used by kind "checkboxes".
    options: Mapped[list] = mapped_column(JSON, default=list)

    tournament: Mapped["Tournament"] = relationship(back_populates="signup_questions")


class SignupAnswer(Base):
    """One player's answer to one signup question."""

    __tablename__ = "tournament_signup_answers"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    question_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournament_signup_questions.id", ondelete="CASCADE")
    )
    tournament_player_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tournament_players.id", ondelete="CASCADE")
    )
    text: Mapped[str] = mapped_column(Text)

    __table_args__ = (
        UniqueConstraint(
            "question_id", "tournament_player_id", name="uq_signup_answer"
        ),
    )
