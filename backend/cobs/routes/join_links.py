"""Public join link (QR code): guests join or find themselves, accounts join."""

import uuid
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import JSONResponse

from cobs.auth.dependencies import get_current_user
from cobs.auth.jwt import create_access_token, verify_password
from cobs.database import get_db
from cobs.logic import mail
from cobs.logic.pending import needs_confirmation, start_pending
from cobs.logic.players import (
    NAME_TAKEN_IN_TOURNAMENT,
    REGISTRATION_CLOSED,
    add_player_to_tournament,
    broadcast_player_joined,
    check_join,
    name_taken_in_tournament,
    new_guest,
    registration_open,
)
from cobs.logic.signup_questions import (
    amount_answer_for_player,
    visible_questions,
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
from cobs.schemas.signup import (
    JoinDoneResponse,
    JoinTokenResponse,
    PendingSignupResponse,
)
from cobs.schemas.tournament import AnswersBody, JoinCheckResponse, SignupAnswerInput

router = APIRouter(prefix="/join-links/{token}", tags=["join-links"])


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
    background: BackgroundTasks,
) -> tuple[uuid.UUID, bool]:
    """Let an account join (idempotent); commits and announces a new player.
    Returns the tournament id and whether the completion mail was scheduled."""
    try:
        await check_join(db, tournament, user, require_open=True)
    except HTTPException:
        await db.rollback()
        raise
    tp, created = await add_player_to_tournament(db, tournament, user, answers)
    tournament_id = tournament.id
    completion_mail_sent = (
        created
        and tournament.signup_flow_enabled
        and tournament.payment_deadline_hours is not None
    )
    amount = ""
    pay_deadline = None
    if completion_mail_sent:
        amount = await amount_answer_for_player(db, tournament_id, tp.id)
        pay_deadline = tp.confirmed_at + timedelta(hours=tournament.payment_deadline_hours)
    await db.commit()
    if created:
        await broadcast_player_joined(tournament_id, tp)
        voting = (
            tournament.signup_flow_enabled
            and tournament.status == TournamentStatus.VOTING
        )
        if tournament.signup_flow_enabled and (pay_deadline is not None or voting):
            background.add_task(
                mail.try_send_new_player_mails,
                tournament,
                to=user.email or "",
                username=user.username,
                amount=amount,
                pay_deadline=pay_deadline,
                voting=voting,
            )
    return tournament_id, completion_mail_sent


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
        signup_questions=await visible_questions(db, tournament),
        email_required=tournament.signup_flow_enabled,
        capacity=tournament.capacity,
    )


async def _check_guest(db: AsyncSession, tournament: Tournament, username: str) -> None:
    """What a guest join checks before it creates the guest."""
    if tournament.signup_flow_enabled:
        # A guest has no mail address to confirm.
        raise HTTPException(
            status_code=400, detail="Gäste können bei diesem Event nicht teilnehmen"
        )
    if not tournament.is_casual:
        raise HTTPException(status_code=400, detail="Gäste nur in Casual-Turnieren")
    if not await registration_open(db, tournament):
        raise HTTPException(status_code=400, detail=REGISTRATION_CLOSED)
    if await username_taken(db, username):
        raise HTTPException(
            status_code=409,
            detail="Name gehört zu einem Account. Bitte mit Passwort beitreten.",
        )


@router.post("/guests", response_model=TokenResponse, status_code=201)
async def join_as_guest(
    token: str,
    body: GuestJoinRequest,
    db: AsyncSession = Depends(get_db),
):
    tournament = await _load(token, db)
    await _check_guest(db, tournament, body.username)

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


@router.post(
    "/guests/check",
    response_model=JoinCheckResponse,
    response_model_exclude_none=True,
)
async def guest_check(
    token: str,
    body: GuestJoinRequest,
    db: AsyncSession = Depends(get_db),
):
    """Apply the rules of a guest join before the signup questions are answered.
    A guest is always new."""
    try:
        tournament = await _load(token, db)
        await _check_guest(db, tournament, body.username)
        if await name_taken_in_tournament(db, tournament.id, body.username):
            raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)
    finally:
        await db.rollback()
    return JoinCheckResponse(already_joined=False)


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


@router.post("/account", response_model=JoinTokenResponse)
async def join_with_account(
    token: str,
    body: AccountJoinRequest,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """Like /tournaments/join: find or create the account, then join."""
    tournament = await _load(token, db)

    # The password first: what follows must not tell a stranger anything
    # about the account.
    account = await find_user_by_login_name(db, body.username)
    if account is not None and not verify_password(body.password, account.password_hash):
        raise HTTPException(status_code=401, detail="Invalid password")

    if await needs_confirmation(db, tournament, account, body.email):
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
    tournament_id, completion_mail_sent = await _join_account(
        db, tournament, user, body.answers, background
    )
    return JoinTokenResponse(
        access_token=create_access_token(str(user_id)),
        user_id=user_id,
        tournament_id=tournament_id,
        completion_mail_sent=completion_mail_sent,
    )


@router.post(
    "/account/check",
    response_model=JoinCheckResponse,
    response_model_exclude_none=True,
)
async def account_check(
    token: str,
    body: AccountJoinRequest,
    db: AsyncSession = Depends(get_db),
):
    """Apply the rules of /account before the signup questions are answered;
    a new account is rolled back."""
    email = None
    try:
        tournament = await _load(token, db)
        user = await resolve_account(
            db, body.username, body.password, body.first_name, body.last_name
        )
        if user.email_confirmed_at is not None:
            email = user.email
        already_joined = await check_join(db, tournament, user, require_open=True)
    finally:
        await db.rollback()
    return JoinCheckResponse(already_joined=already_joined, email=email)


@router.post(
    "/me/check",
    response_model=JoinCheckResponse,
    response_model_exclude_none=True,
)
async def me_check(
    token: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Apply the rules of /me before the signup questions are answered."""
    email = user.email if user.email_confirmed_at is not None else None
    try:
        tournament = await _load(token, db)
        already_joined = await check_join(db, tournament, user, require_open=True)
    finally:
        await db.rollback()
    return JoinCheckResponse(already_joined=already_joined, email=email)


@router.post("/me", response_model=JoinDoneResponse)
async def join_logged_in(
    token: str,
    background: BackgroundTasks,
    body: LoggedInJoinRequest = LoggedInJoinRequest(),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tournament = await _load(token, db)
    if await needs_confirmation(db, tournament, user, body.email):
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
    tournament_id, completion_mail_sent = await _join_account(
        db, tournament, user, body.answers, background
    )
    return JoinDoneResponse(
        tournament_id=tournament_id,
        completion_mail_sent=completion_mail_sent,
    )
