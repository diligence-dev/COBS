"""Joining a tournament: shared by the join-code routes and the join-link routes."""

import secrets
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.jwt import hash_password
from cobs.logic.ws_manager import manager
from cobs.models.cube import TournamentCube
from cobs.models.draft import Draft
from cobs.models.tournament import (
    SignupAnswer,
    SignupQuestion,
    Tournament,
    TournamentPlayer,
    TournamentStatus,
)
from cobs.models.user import User
from cobs.models.vote import CubeVote, VoteType
from cobs.schemas.tournament import SignupAnswerInput

NAME_TAKEN_IN_TOURNAMENT = "Name ist in diesem Turnier schon vergeben"


def new_guest(tournament_id: uuid.UUID, username: str) -> User:
    """The only way guests are created: is_guest and guest_tournament_id always
    go together. The password is a random value nobody knows."""
    if tournament_id is None:
        raise ValueError("a guest needs a tournament")
    return User(
        username=username,
        password_hash=hash_password(secrets.token_urlsafe(32)),
        is_guest=True,
        guest_tournament_id=tournament_id,
    )


async def find_player(
    db: AsyncSession, tournament_id: uuid.UUID, user_id: uuid.UUID
) -> TournamentPlayer | None:
    result = await db.execute(
        select(TournamentPlayer).where(
            TournamentPlayer.tournament_id == tournament_id,
            TournamentPlayer.user_id == user_id,
        )
    )
    return result.scalar_one_or_none()


async def name_taken_in_tournament(
    db: AsyncSession, tournament_id: uuid.UUID, name: str
) -> bool:
    """True if a player of this tournament (guest or account) has this name,
    ignoring case and surrounding whitespace."""
    result = await db.execute(
        select(TournamentPlayer.id)
        .join(User, User.id == TournamentPlayer.user_id)
        .where(
            TournamentPlayer.tournament_id == tournament_id,
            func.lower(func.trim(User.username)) == name.strip().lower(),
        )
        .limit(1)
    )
    return result.first() is not None


async def signup_questions(
    db: AsyncSession, tournament_id: uuid.UUID
) -> list[SignupQuestion]:
    """The tournament's signup questions, in the order they are shown."""
    result = await db.execute(
        select(SignupQuestion)
        .where(SignupQuestion.tournament_id == tournament_id)
        .order_by(SignupQuestion.position)
    )
    return list(result.scalars().all())


def validate_answers(
    questions: list[SignupQuestion], answers: list[SignupAnswerInput]
) -> list[SignupAnswerInput]:
    """Return the non-blank answers in question order.

    Raises HTTPException 422 if a required question is missing or blank.
    """
    answers_by_question = {answer.question_id: answer.text for answer in answers}
    validated: list[SignupAnswerInput] = []
    for question in questions:
        text = answers_by_question.get(question.id, "")
        if not text.strip():
            if question.required:
                raise HTTPException(
                    status_code=422, detail="Bitte alle Anmeldefragen beantworten"
                )
            continue
        validated.append(SignupAnswerInput(question_id=question.id, text=text))
    return validated


async def add_player_to_tournament(
    db: AsyncSession, tournament: Tournament, user: User, answers: list[SignupAnswerInput]
) -> tuple[TournamentPlayer, bool]:
    """Return (player, newly created). Only flushes; the caller commits.

    A new player gets a NEUTRAL vote for every cube of the tournament and must
    answer every required signup question; optional ones may be omitted or left
    blank. On a name collision the session is rolled back before the 409 is
    raised.
    """
    existing = await find_player(db, tournament.id, user.id)
    if existing is not None:
        return existing, False

    if await name_taken_in_tournament(db, tournament.id, user.username):
        await db.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)

    tp = TournamentPlayer(
        tournament_id=tournament.id,
        user_id=user.id,
        confirmed_at=datetime.now(timezone.utc),
    )
    db.add(tp)
    await db.flush()

    questions = await signup_questions(db, tournament.id)
    try:
        validated = validate_answers(questions, answers)
    except HTTPException:
        await db.rollback()
        raise
    for answer_input in validated:
        db.add(SignupAnswer(
            question_id=answer_input.question_id,
            tournament_player_id=tp.id,
            text=answer_input.text,
        ))

    tc_result = await db.execute(
        select(TournamentCube).where(TournamentCube.tournament_id == tournament.id)
    )
    for tc in tc_result.scalars().all():
        db.add(CubeVote(
            tournament_player_id=tp.id,
            tournament_cube_id=tc.id,
            vote=VoteType.NEUTRAL,
        ))
    await db.flush()
    return tp, True


async def registration_open(db: AsyncSession, tournament: Tournament) -> bool:
    """New players may join while the status is SETUP/VOTING and no draft exists."""
    if tournament.status not in (TournamentStatus.SETUP, TournamentStatus.VOTING):
        return False
    draft_count = await db.scalar(
        select(func.count()).where(Draft.tournament_id == tournament.id)
    )
    return not draft_count


async def broadcast_player_joined(tournament_id: uuid.UUID, tp: TournamentPlayer) -> None:
    """Call after the commit, and only for a newly created player."""
    await manager.broadcast(
        str(tournament_id), "player_joined", {"tournament_player_id": str(tp.id)}
    )
