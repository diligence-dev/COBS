"""Public join link (QR code): guests join or find themselves, accounts join."""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import JSONResponse

from cobs.auth.dependencies import get_current_user
from cobs.auth.jwt import create_access_token, verify_password
from cobs.database import get_db
from cobs.logic import waitlist
from cobs.logic.pending import confirmed_with, start_pending
from cobs.logic.players import (
    NAME_TAKEN_IN_TOURNAMENT,
    add_player_to_tournament,
    broadcast_player_joined,
    find_player,
    new_guest,
    registration_open,
    signup_questions,
)
from cobs.models.tournament import Tournament, TournamentPlayer, TournamentStatus
from cobs.models.user import User
from cobs.routes.auth import find_user_by_login_name, username_taken
from cobs.routes.tournaments import resolve_account
from cobs.schemas.auth import TokenResponse
from cobs.schemas.join_link import (
    AccountJoinRequest,
    GuestJoinRequest,
    JoinLinkGuest,
    JoinLinkInfo,
    LoggedInJoinRequest,
)
from cobs.schemas.signup import PendingSignupResponse
from cobs.schemas.tournament import SignupAnswerInput

router = APIRouter(prefix="/join-links/{token}", tags=["join-links"])

REGISTRATION_CLOSED = "Anmeldung ist geschlossen"


async def _load(token: str, db: AsyncSession) -> Tournament:
    result = await db.execute(select(Tournament).where(Tournament.join_token == token))
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Link ungültig")
    if tournament.status == TournamentStatus.FINISHED:
        raise HTTPException(status_code=410, detail="Turnier ist beendet")
    return tournament


async def _join_account(
    db: AsyncSession,
    tournament: Tournament,
    user: User,
    answers: list[SignupAnswerInput],
) -> uuid.UUID:
    """Let an account join (idempotent); commits and announces a new player.
    Returns the tournament id."""
    if await find_player(db, tournament.id, user.id) is None and not await registration_open(
        db, tournament
    ):
        await db.rollback()
        raise HTTPException(status_code=400, detail=REGISTRATION_CLOSED)
    tp, created = await add_player_to_tournament(db, tournament, user, answers)
    tournament_id = tournament.id
    await db.commit()
    if created:
        await broadcast_player_joined(tournament_id, tp)
    return tournament_id


@router.get("", response_model=JoinLinkInfo)
async def join_link_info(token: str, db: AsyncSession = Depends(get_db)):
    tournament = await _load(token, db)
    result = await db.execute(
        select(TournamentPlayer.id, User.username)
        .join(User, User.id == TournamentPlayer.user_id)
        .where(TournamentPlayer.tournament_id == tournament.id, User.is_guest.is_(True))
        .order_by(func.lower(User.username), User.username)
    )
    guests = [
        JoinLinkGuest(tournament_player_id=tp_id, username=name)
        for tp_id, name in result.all()
    ]
    return JoinLinkInfo(
        tournament_id=tournament.id,
        tournament_name=tournament.name,
        status=tournament.status,
        is_casual=tournament.is_casual,
        registration_open=await registration_open(db, tournament),
        guests=guests,
        signup_questions=await signup_questions(db, tournament.id),
        email_required=tournament.require_email,
    )


@router.post("/guests", response_model=TokenResponse, status_code=201)
async def join_as_guest(
    token: str,
    body: GuestJoinRequest,
    db: AsyncSession = Depends(get_db),
):
    tournament = await _load(token, db)
    if tournament.require_email:
        raise HTTPException(
            status_code=400, detail="Gäste können bei diesem Event nicht teilnehmen"
        )
    if not tournament.is_casual:
        raise HTTPException(status_code=400, detail="Gäste nur in Casual-Turnieren")
    if not await registration_open(db, tournament):
        raise HTTPException(status_code=400, detail=REGISTRATION_CLOSED)
    if await username_taken(db, body.username):
        raise HTTPException(
            status_code=409,
            detail="Name gehört zu einem Account. Bitte mit Passwort beitreten.",
        )

    tournament_id = tournament.id
    guest = new_guest(tournament_id, body.username)
    db.add(guest)
    try:
        await db.flush()
    except IntegrityError:
        # Another guest with the same name was faster.
        await db.rollback()
        raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)

    tp, _ = await add_player_to_tournament(db, tournament, guest, body.answers)
    guest_id = guest.id
    await db.commit()

    await broadcast_player_joined(tournament_id, tp)
    return TokenResponse(
        access_token=create_access_token(str(guest_id)), user_id=guest_id
    )


@router.post("/guests/{tournament_player_id}/session", response_model=TokenResponse)
async def guest_session(
    token: str,
    tournament_player_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
):
    """A token for an existing guest of this tournament (lost session).
    Works also after registration closed."""
    tournament = await _load(token, db)
    result = await db.execute(
        select(User)
        .join(TournamentPlayer, TournamentPlayer.user_id == User.id)
        .where(
            TournamentPlayer.id == tournament_player_id,
            TournamentPlayer.tournament_id == tournament.id,
            User.is_guest.is_(True),
            User.guest_tournament_id == tournament.id,
        )
    )
    guest = result.scalar_one_or_none()
    if not guest:
        raise HTTPException(status_code=404, detail="Gast nicht gefunden")
    return TokenResponse(
        access_token=create_access_token(str(guest.id)), user_id=guest.id
    )


@router.post("/account", response_model=TokenResponse)
async def join_with_account(
    token: str,
    body: AccountJoinRequest,
    db: AsyncSession = Depends(get_db),
):
    """Like /tournaments/join: find or create the account, then join."""
    tournament = await _load(token, db)

    if tournament.require_email:
        user = await find_user_by_login_name(db, body.username)
        if (
            user is not None
            and confirmed_with(user, body.email)
            and await waitlist.seat_free(db, tournament)
        ):
            if not verify_password(body.password, user.password_hash):
                raise HTTPException(status_code=401, detail="Invalid password")
            tournament_id = await _join_account(db, tournament, user, body.answers)
            await db.commit()
            return TokenResponse(
                access_token=create_access_token(str(user.id)), user_id=user.id
            )

        row = await start_pending(
            db,
            tournament,
            username=body.username,
            password=body.password,
            first_name=body.first_name,
            last_name=body.last_name,
            email=body.email,
            answers=body.answers,
        )
        await db.commit()
        return JSONResponse(
            status_code=202,
            content=PendingSignupResponse(
                email=row.email, expires_at=row.expires_at
            ).model_dump(mode="json"),
        )

    user = await resolve_account(
        db, body.username, body.password, body.first_name, body.last_name
    )
    user_id = user.id
    await _join_account(db, tournament, user, body.answers)
    return TokenResponse(
        access_token=create_access_token(str(user_id)), user_id=user_id
    )


@router.post("/me")
async def join_logged_in(
    token: str,
    body: LoggedInJoinRequest = LoggedInJoinRequest(),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tournament = await _load(token, db)
    if tournament.require_email and (
        not confirmed_with(user, body.email)
        or not await waitlist.seat_free(db, tournament)
    ):
        row = await start_pending(
            db,
            tournament,
            username=user.username,
            first_name=user.first_name,
            last_name=user.last_name,
            email=body.email,
            answers=body.answers,
            user=user,
        )
        await db.commit()
        return JSONResponse(
            status_code=202,
            content=PendingSignupResponse(
                email=row.email, expires_at=row.expires_at
            ).model_dump(mode="json"),
        )
    tournament_id = await _join_account(db, tournament, user, body.answers)
    return {"tournament_id": str(tournament_id)}
