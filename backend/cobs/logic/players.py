"""Joining a tournament: shared by the join-code routes and the join-link routes."""

import secrets
import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.jwt import hash_password
from cobs.logic.signup import answer_texts
from cobs.logic.signup_questions import answerable_questions, all_questions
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
REGISTRATION_CLOSED = "Anmeldung ist geschlossen"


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
    db: AsyncSession, tournament: Tournament
) -> list[SignupQuestion]:
    """The questions answered at signup; flag off keeps the legacy behavior."""
    if tournament.signup_flow_enabled:
        return await answerable_questions(db, tournament)
    return await all_questions(db, tournament.id)


async def add_player_to_tournament(
    db: AsyncSession,
    tournament: Tournament,
    user: User,
    answers: list[SignupAnswerInput],
    *,
    checked_texts: dict[uuid.UUID, str] | None = None,
) -> tuple[TournamentPlayer, bool]:
    """Return (player, newly created). Only flushes; the caller commits.

    A new player gets a NEUTRAL vote for every cube of the tournament and must
    answer every required signup question; optional ones may be omitted or left
    blank (see answer_texts). On a name collision or an invalid answer the
    session is rolled back before the 409 or 422 is raised.

    `checked_texts` are answers that were already checked when a signup was
    staged for mail confirmation: they are stored as they are, without `answers`
    being looked at, and only for questions that still exist. Confirming must
    not fail because the questions changed while the mail was under way.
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

    questions = await signup_questions(db, tournament)
    if checked_texts is not None:
        known = {question.id for question in questions}
        texts = {
            question_id: text
            for question_id, text in checked_texts.items()
            if question_id in known
        }
    else:
        try:
            texts = answer_texts(questions, answers)
        except HTTPException:
            await db.rollback()
            raise
    for question_id, text in texts.items():
        db.add(SignupAnswer(
            question_id=question_id,
            tournament_player_id=tp.id,
            text=text,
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


async def check_join(
    db: AsyncSession, tournament: Tournament, user: User, *, require_open: bool
) -> bool:
    """Whether `user` could join, before the signup questions are answered.

    True if `user` already is a player (who skips the questions). Otherwise
    raises what the join would raise: 400 if `require_open` and registration is
    closed, 409 if the name is taken in this tournament; else False.
    Writes nothing; the caller rolls back."""
    if await find_player(db, tournament.id, user.id) is not None:
        return True
    if require_open and not await registration_open(db, tournament):
        raise HTTPException(status_code=400, detail=REGISTRATION_CLOSED)
    if await name_taken_in_tournament(db, tournament.id, user.username):
        raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)
    return False


async def broadcast_player_joined(tournament_id: uuid.UUID, tp: TournamentPlayer) -> None:
    """Call after the commit, and only for a newly created player."""
    await manager.broadcast(
        str(tournament_id), "player_joined", {"tournament_player_id": str(tp.id)}
    )
