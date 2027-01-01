import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel as PydanticBaseModel

from cobs.logic.ws_manager import manager
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.responses import JSONResponse

from cobs.auth import permissions
from cobs.auth.dependencies import (
    get_current_user,
    require_organizer,
    require_staff,
    require_tournament_manager,
)
from cobs.auth.jwt import create_access_token, hash_password, verify_password
from cobs.database import get_db
from cobs.logic import mail, waitlist
from cobs.logic.areas import resolve_area_for_create
from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    DEFAULT_COMPLETION_SUBJECT,
    PAYMENT_DETAILS_MARKER,
)
from cobs.logic.pending import needs_confirmation, start_pending
from cobs.logic.players import (
    add_player_to_tournament,
    broadcast_player_joined,
    check_join,
)
from cobs.logic.secrets import encrypt_secret
from cobs.logic.signup_questions import (
    SYSTEM_AMOUNT,
    all_questions,
    amount_answer_for_player,
    ensure_locked_questions,
    visible_questions,
)
from cobs.models.area import Area
from cobs.models.base import new_join_token
from cobs.models.cube import Cube, TournamentCube
from cobs.models.draft import Draft
from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import (
    SignupAnswer,
    SignupQuestion,
    Tournament,
    TournamentPlayer,
    TournamentStatus,
    TournamentTeamMember,
)
from cobs.models.user import User
from cobs.models.vote import CubeVote, VoteType
from cobs.routes.auth import find_user_by_login_name, validate_new_account
from cobs.schemas.auth import TokenResponse
from cobs.schemas.join_link import JoinLinkToken
from cobs.schemas.signup import (
    JoinByCodeResponse,
    JoinTokenResponse,
    PendingSignupInfo,
    PendingSignupResponse,
    SignupSettings,
    SignupSettingsUpdate,
)
from cobs.schemas.tournament import (
    JoinByCodeRequest,
    JoinCheckRequest,
    JoinCheckResponse,
    JoinQuestions,
    JoinTournamentRequest,
    PaidUpdate,
    PaymentReminderFailure,
    PaymentReminderRequest,
    PaymentReminderResult,
    PaymentStatusEntry,
    PlayerSignupAnswers,
    SignupAnswerResponse,
    SignupQuestionResponse,
    SignupQuestionsUpdate,
    TournamentCreate,
    TournamentCubeResponse,
    TournamentDetailResponse,
    TournamentPlayerResponse,
    TournamentResponse,
    TournamentUpdate,
    WaitlistEntry,
)

router = APIRouter(prefix="/tournaments", tags=["tournaments"])


def _generate_join_code() -> str:
    return secrets.token_hex(4).upper()[:8]


@router.get("", response_model=list[TournamentResponse])
async def list_tournaments(
    user: User = Depends(require_staff),
    db: AsyncSession = Depends(get_db),
):
    """Sysadmins see all tournaments, everyone else the ones they manage."""
    query = (
        select(Tournament)
        .options(selectinload(Tournament.area))
        .order_by(Tournament.created_at.desc())
    )
    managed = await permissions.managed_tournament_ids(db, user)
    if managed is not None:
        query = query.where(Tournament.id.in_(managed))
    result = await db.execute(query)
    tournaments = result.scalars().all()

    responses = []
    for t in tournaments:
        player_count = await db.scalar(
            select(func.count()).where(TournamentPlayer.tournament_id == t.id)
        )
        cube_count = await db.scalar(
            select(func.count()).where(TournamentCube.tournament_id == t.id)
        )
        responses.append(
            TournamentResponse(
                id=t.id,
                name=t.name,
                status=t.status,
                join_code=t.join_code,
                max_rounds=t.max_rounds,
                is_test=t.is_test,
                is_casual=t.is_casual,
                seed=t.seed,
                player_count=player_count or 0,
                cube_count=cube_count or 0,
                area_id=t.area_id,
                area_name=t.area.name,
                signup_flow_enabled=t.signup_flow_enabled,
                confirm_expiry_hours=t.confirm_expiry_hours,
                capacity=t.capacity,
            )
        )
    return responses


@router.post("", response_model=TournamentResponse, status_code=201)
async def create_tournament(
    body: TournamentCreate,
    user: User = Depends(require_organizer),
    db: AsyncSession = Depends(get_db),
):
    if body.is_casual and len(body.cube_ids) != 1:
        raise HTTPException(
            status_code=422, detail="cube_ids: Casual-Turnier braucht genau einen Cube"
        )

    area = await resolve_area_for_create(db, user, body.area_id)
    area_id, area_name = area.id, area.name
    tournament = Tournament(
        name=body.name,
        max_rounds=body.max_rounds,
        join_code=_generate_join_code(),
        is_casual=body.is_casual,
        area_id=area_id,
    )
    db.add(tournament)
    await db.flush()
    # Whoever creates the tournament is in its team.
    db.add(TournamentTeamMember(tournament_id=tournament.id, user_id=user.id))

    for cube_id in body.cube_ids:
        result = await db.execute(select(Cube).where(Cube.id == cube_id))
        cube_obj = result.scalar_one_or_none()
        if not cube_obj:
            raise HTTPException(status_code=404, detail=f"Cube {cube_id} not found")
        tc = TournamentCube(tournament_id=tournament.id, cube_id=cube_id, max_players=cube_obj.max_players)
        db.add(tc)

    await db.commit()
    await db.refresh(tournament)

    return TournamentResponse(
        id=tournament.id,
        name=tournament.name,
        status=tournament.status,
        join_code=tournament.join_code,
        max_rounds=tournament.max_rounds,
        is_test=tournament.is_test,
        is_casual=tournament.is_casual,
        seed=tournament.seed,
        player_count=0,
        cube_count=len(body.cube_ids),
        area_id=area_id,
        area_name=area_name,
        signup_flow_enabled=tournament.signup_flow_enabled,
        confirm_expiry_hours=tournament.confirm_expiry_hours,
        capacity=tournament.capacity,
    )


@router.get("/mine", response_model=list[TournamentResponse])
async def my_tournaments(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """List tournaments for the current player."""
    result = await db.execute(
        select(TournamentPlayer)
        .where(TournamentPlayer.user_id == user.id)
        .options(selectinload(TournamentPlayer.tournament).selectinload(Tournament.area))
    )
    tps = result.scalars().all()

    responses = []
    for tp in tps:
        t = tp.tournament
        player_count = await db.scalar(
            select(func.count()).where(TournamentPlayer.tournament_id == t.id)
        )
        cube_count = await db.scalar(
            select(func.count()).where(TournamentCube.tournament_id == t.id)
        )
        responses.append(TournamentResponse(
            id=t.id, name=t.name, status=t.status, join_code=t.join_code,
            max_rounds=t.max_rounds, is_test=t.is_test, is_casual=t.is_casual, seed=t.seed,
            player_count=player_count or 0, cube_count=cube_count or 0,
            area_id=t.area_id, area_name=t.area.name,
            signup_flow_enabled=t.signup_flow_enabled, confirm_expiry_hours=t.confirm_expiry_hours,
            capacity=t.capacity,
        ))
    return responses


@router.get("/join-questions", response_model=JoinQuestions)
async def join_questions(join_code: str, db: AsyncSession = Depends(get_db)):
    """The signup questions behind a join code (public, for the join form)."""
    tournament = await db.scalar(
        select(Tournament).where(Tournament.join_code == join_code.upper())
    )
    if tournament is None:
        raise HTTPException(status_code=404, detail="Invalid join code")
    return JoinQuestions(
        questions=await visible_questions(db, tournament),
        email_required=tournament.signup_flow_enabled,
        capacity=tournament.capacity,
    )


@router.post(
    "/join-check",
    response_model=JoinCheckResponse,
    response_model_exclude_none=True,
)
async def join_check(body: JoinCheckRequest, db: AsyncSession = Depends(get_db)):
    """Apply the rules of /join before the signup questions are answered.

    A new account would only be created by the join itself, so the row the
    check creates is rolled back; an existing account has its password checked.
    """
    email = None
    try:
        result = await db.execute(
            select(Tournament).where(Tournament.join_code == body.join_code.upper())
        )
        tournament = result.scalar_one_or_none()
        if not tournament:
            raise HTTPException(status_code=404, detail="Invalid join code")
        if tournament.status == TournamentStatus.FINISHED:
            raise HTTPException(status_code=400, detail="Tournament is finished")

        user = await resolve_account(
            db, body.username, body.password, body.first_name, body.last_name
        )
        if user.email_confirmed_at is not None:
            email = user.email
        already_joined = await check_join(
            db, tournament, user, require_open=tournament.is_casual
        )
    finally:
        await db.rollback()
    return JoinCheckResponse(already_joined=already_joined, email=email)


@router.post(
    "/join-by-code-check",
    response_model=JoinCheckResponse,
    response_model_exclude_none=True,
)
async def join_by_code_check(
    body: JoinByCodeRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Apply the rules of /join-by-code before the signup questions are answered."""
    email = user.email if user.email_confirmed_at is not None else None
    try:
        result = await db.execute(
            select(Tournament).where(Tournament.join_code == body.join_code.upper())
        )
        tournament = result.scalar_one_or_none()
        if not tournament:
            raise HTTPException(status_code=404, detail="Ungültiger Join-Code")
        if tournament.status == TournamentStatus.FINISHED:
            raise HTTPException(status_code=400, detail="Turnier ist beendet")

        already_joined = await check_join(
            db, tournament, user, require_open=tournament.is_casual
        )
    finally:
        await db.rollback()
    return JoinCheckResponse(already_joined=already_joined, email=email)


@router.get("/{tournament_id}", response_model=TournamentDetailResponse)
async def get_tournament(
    tournament_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Tournament)
        .where(Tournament.id == tournament_id)
        .options(
            selectinload(Tournament.players).selectinload(TournamentPlayer.user),
            selectinload(Tournament.tournament_cubes).selectinload(TournamentCube.cube),
            selectinload(Tournament.signup_questions),
            selectinload(Tournament.area),
        )
    )
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")

    players = [
        TournamentPlayerResponse(
            id=tp.id,
            user_id=tp.user_id,
            username=tp.user.username,
            match_points=tp.match_points,
            game_wins=tp.game_wins,
            game_losses=tp.game_losses,
            dropped=tp.dropped,
            is_guest=tp.user.is_guest,
        )
        for tp in tournament.players
    ]

    cubes = [
        TournamentCubeResponse(
            id=tc.id,
            cube_id=tc.cube_id,
            cube_name=tc.cube.name,
            cube_description=tc.cube.description,
            cube_notes=tc.cube.notes,
            cube_image_url=tc.cube.image_url,
            cube_artist=tc.cube.artist,
            max_players=tc.max_players,
        )
        for tc in tournament.tournament_cubes
    ]

    return TournamentDetailResponse(
        id=tournament.id,
        name=tournament.name,
        status=tournament.status,
        join_code=tournament.join_code,
        max_rounds=tournament.max_rounds,
        is_test=tournament.is_test,
        is_casual=tournament.is_casual,
        seed=tournament.seed,
        player_count=len(players),
        cube_count=len(cubes),
        area_id=tournament.area_id,
        area_name=tournament.area.name,
        signup_flow_enabled=tournament.signup_flow_enabled,
        confirm_expiry_hours=tournament.confirm_expiry_hours,
        capacity=tournament.capacity,
        players=players,
        cubes=cubes,
        signup_questions=tournament.signup_questions,
    )


@router.patch("/{tournament_id}", response_model=TournamentResponse)
async def update_tournament(
    tournament_id: uuid.UUID,
    body: TournamentUpdate,
    background: BackgroundTasks,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Tournament).where(Tournament.id == tournament_id)
    )
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")

    if "area_id" in body.model_fields_set:
        if not permissions.is_sysadmin(user):
            raise HTTPException(status_code=403, detail="Nur Sysadmins verschieben Turniere")
        if await db.get(Area, body.area_id) is None:
            raise HTTPException(status_code=404, detail="Bereich nicht gefunden")

    if tournament.is_casual and body.status == TournamentStatus.VOTING:
        raise HTTPException(status_code=400, detail="Casual-Turnier hat kein Voting")

    if body.max_rounds is not None:
        draft_count = await db.scalar(
            select(func.count()).where(Draft.tournament_id == tournament.id)
        )
        if body.max_rounds < (draft_count or 0):
            raise HTTPException(
                status_code=400,
                detail="max_rounds darf nicht kleiner sein als die Zahl bereits erzeugter Drafts",
            )

    previous_status = tournament.status
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(tournament, field, value)

    await db.commit()
    await db.refresh(tournament)
    await db.refresh(tournament, ["area"])

    if body.status:
        await manager.broadcast(str(tournament_id), "status_changed", {"status": tournament.status.value})

    if (
        previous_status != TournamentStatus.VOTING
        and tournament.status == TournamentStatus.VOTING
        and tournament.signup_flow_enabled
    ):
        result = await db.execute(
            select(User.email, User.username)
            .join(TournamentPlayer, TournamentPlayer.user_id == User.id)
            .where(
                TournamentPlayer.tournament_id == tournament.id,
                TournamentPlayer.dropped.is_(False),
                User.email.is_not(None),
                User.email != "",
            )
        )
        for email, username in result.all():
            background.add_task(
                mail.try_send_voting,
                tournament,
                to=email,
                username=username,
            )

    player_count = await db.scalar(
        select(func.count()).where(TournamentPlayer.tournament_id == tournament.id)
    )
    cube_count = await db.scalar(
        select(func.count()).where(TournamentCube.tournament_id == tournament.id)
    )

    return TournamentResponse(
        id=tournament.id,
        name=tournament.name,
        status=tournament.status,
        join_code=tournament.join_code,
        max_rounds=tournament.max_rounds,
        is_test=tournament.is_test,
        is_casual=tournament.is_casual,
        seed=tournament.seed,
        player_count=player_count or 0,
        cube_count=cube_count or 0,
        area_id=tournament.area_id,
        area_name=tournament.area.name,
        signup_flow_enabled=tournament.signup_flow_enabled,
        confirm_expiry_hours=tournament.confirm_expiry_hours,
        capacity=tournament.capacity,
    )


async def resolve_account(
    db: AsyncSession,
    username: str,
    password: str,
    first_name: str | None,
    last_name: str | None,
) -> User:
    """Find the account by login name and check the password, or create it.

    A new account needs both names; for an existing one they are ignored, so
    accounts from before names were required can still join.
    Only flushes; the caller commits once joining succeeded."""
    user = await find_user_by_login_name(db, username)

    if user:
        if not verify_password(password, user.password_hash):
            raise HTTPException(status_code=401, detail="Invalid password")
        return user

    await validate_new_account(db, username, password, first_name, last_name)
    user = User(
        username=username.strip(),
        password_hash=hash_password(password),
        first_name=first_name,
        last_name=last_name,
    )
    db.add(user)
    await db.flush()
    return user


async def _check_casual_registration(
    db: AsyncSession, tournament: Tournament, user: User
) -> None:
    """Casual tournaments take new players only while registration is open.
    The same rules as the join checks; rolls back before raising."""
    try:
        await check_join(db, tournament, user, require_open=tournament.is_casual)
    except HTTPException:
        await db.rollback()
        raise


@router.post("/join", response_model=JoinTokenResponse)
async def join_tournament(
    body: JoinTournamentRequest,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """Join a tournament by code. Creates player account if it doesn't exist."""
    result = await db.execute(
        select(Tournament).where(Tournament.join_code == body.join_code.upper())
    )
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Invalid join code")

    if tournament.status == TournamentStatus.FINISHED:
        raise HTTPException(status_code=400, detail="Tournament is finished")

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
    await _check_casual_registration(db, tournament, user)
    tp, created = await add_player_to_tournament(db, tournament, user, body.answers)
    tournament_id, user_id = tournament.id, user.id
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
    token = create_access_token(str(user_id))
    return JoinTokenResponse(
        access_token=token,
        user_id=user_id,
        tournament_id=tournament_id,
        completion_mail_sent=completion_mail_sent,
    )


@router.post("/join-by-code", response_model=JoinByCodeResponse, status_code=200)
async def join_tournament_authenticated(
    body: JoinByCodeRequest,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Join a tournament by code as an already authenticated user."""
    result = await db.execute(
        select(Tournament).where(Tournament.join_code == body.join_code.upper())
    )
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Ungültiger Join-Code")

    if tournament.status == TournamentStatus.FINISHED:
        raise HTTPException(status_code=400, detail="Turnier ist beendet")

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

    await _check_casual_registration(db, tournament, user)
    tp, created = await add_player_to_tournament(db, tournament, user, body.answers)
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
    return JoinByCodeResponse(
        tournament_id=tournament_id,
        completion_mail_sent=completion_mail_sent,
    )


@router.post("/{tournament_id}/players/me/resend-completion", status_code=204)
async def resend_completion_mail(
    tournament_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Send the caller their completion mail again, synchronously."""
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    tp = await db.scalar(
        select(TournamentPlayer).where(
            TournamentPlayer.tournament_id == tournament_id,
            TournamentPlayer.user_id == user.id,
        )
    )
    if tp is None:
        raise HTTPException(
            status_code=404, detail="Not a participant in this tournament"
        )
    if (
        not tournament.signup_flow_enabled
        or tournament.payment_deadline_hours is None
        or tp.confirmed_at is None
        or not user.email
    ):
        raise HTTPException(
            status_code=400, detail="Bestätigungsmail nicht verfügbar"
        )
    amount = await amount_answer_for_player(db, tournament_id, tp.id)
    pay_deadline = tp.confirmed_at + timedelta(hours=tournament.payment_deadline_hours)
    try:
        await mail.send_completion(
            tournament,
            to=user.email,
            username=user.username,
            amount=amount,
            pay_deadline=pay_deadline,
        )
    except RuntimeError:
        raise HTTPException(
            status_code=502, detail="Die Mail konnte nicht verschickt werden."
        )
    return Response(status_code=204)


@router.get("/{tournament_id}/join-link", response_model=JoinLinkToken)
async def get_join_link(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    return JoinLinkToken(join_token=tournament.join_token)


@router.post("/{tournament_id}/join-link/rotate", response_model=JoinLinkToken)
async def rotate_join_link(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    """Replace the join link; the old one stops working at once. Existing
    sessions stay valid."""
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    tournament.join_token = new_join_token()
    join_token = tournament.join_token
    await db.commit()
    return JoinLinkToken(join_token=join_token)


@router.put(
    "/{tournament_id}/signup-questions",
    response_model=list[SignupQuestionResponse],
)
async def set_signup_questions(
    tournament_id: uuid.UUID,
    body: SignupQuestionsUpdate,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    """Save the signup questions; the order of the list is the order shown.

    A question sent with the id of one of this tournament's questions is updated
    and keeps its answers; one without (or with an unknown) id is new. Questions
    left out are deleted together with their answers; if any of them has
    answers, only with ``delete_answered`` set (otherwise 409, nothing changes).
    Locked questions are never deleted and only their texts/help are editable.
    """
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    existing = {
        question.id: question for question in await all_questions(db, tournament_id)
    }
    locked_ids = {
        question.id
        for question in existing.values()
        if question.system_key is not None
    }
    kept = {data.id for data in body.questions}
    removed = [
        question_id
        for question_id in existing
        if question_id not in kept and question_id not in locked_ids
    ]
    if removed and not body.delete_answered:
        answered = await db.scalar(
            select(SignupAnswer.id).where(SignupAnswer.question_id.in_(removed)).limit(1)
        )
        if answered is not None:
            raise HTTPException(
                status_code=409, detail="Frage mit Antworten würde gelöscht"
            )
    for position, data in enumerate(body.questions):
        question = existing.pop(data.id, None)
        if question is None:
            question = SignupQuestion(tournament_id=tournament_id)
            db.add(question)
        if question.system_key is not None:
            question.text_de = data.text_de
            question.text_en = data.text_en
            question.help_de = data.help_de
            question.help_en = data.help_en
            if question.system_key == SYSTEM_AMOUNT:
                question.prefill = data.prefill or None
            else:
                question.prefill = None
        else:
            question.position = position
            question.kind = data.kind
            question.text_de = data.text_de
            question.text_en = data.text_en
            question.help_de = data.help_de
            question.help_en = data.help_en
            question.required = data.required
            question.options = [option.model_dump() for option in data.options]
            question.prefill = None
    to_delete = [
        question for question in existing.values() if question.system_key is None
    ]
    if to_delete:
        # Explicit, so it does not depend on the database enforcing ON DELETE CASCADE.
        await db.execute(
            delete(SignupAnswer).where(
                SignupAnswer.question_id.in_(
                    [question.id for question in to_delete]
                )
            )
        )
        for question in to_delete:
            await db.delete(question)
    if tournament.signup_flow_enabled:
        await ensure_locked_questions(db, tournament)
    await db.commit()
    return await all_questions(db, tournament_id)


@router.get(
    "/{tournament_id}/signup-answers",
    response_model=list[PlayerSignupAnswers],
)
async def signup_answers(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    """The answers of all players, grouped by player, in question order."""
    if not await db.get(Tournament, tournament_id):
        raise HTTPException(status_code=404, detail="Tournament not found")
    result = await db.execute(
        select(
            TournamentPlayer.id,
            User.username,
            SignupQuestion.id,
            SignupQuestion.text_de,
            SignupQuestion.text_en,
            SignupAnswer.text,
        )
        .join(User, User.id == TournamentPlayer.user_id)
        .join(SignupAnswer, SignupAnswer.tournament_player_id == TournamentPlayer.id)
        .join(SignupQuestion, SignupQuestion.id == SignupAnswer.question_id)
        .where(TournamentPlayer.tournament_id == tournament_id)
        .order_by(TournamentPlayer.created_at, SignupQuestion.position)
    )
    by_player: dict[uuid.UUID, PlayerSignupAnswers] = {}
    for player_id, username, question_id, text_de, text_en, text in result.all():
        if player_id not in by_player:
            by_player[player_id] = PlayerSignupAnswers(
                tournament_player_id=player_id, username=username, answers=[]
            )
        by_player[player_id].answers.append(
            SignupAnswerResponse(
                question_id=question_id,
                question_de=text_de,
                question_en=text_en,
                text=text,
            )
        )
    return list(by_player.values())


@router.patch("/{tournament_id}/players/{tp_id}/drop")
async def drop_player(
    tournament_id: uuid.UUID,
    tp_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(TournamentPlayer).where(
            TournamentPlayer.id == tp_id,
            TournamentPlayer.tournament_id == tournament_id,
        )
    )
    tp = result.scalar_one_or_none()
    if not tp:
        raise HTTPException(status_code=404, detail="Player not found")

    if tp.user_id != user.id and not await permissions.can_manage_tournament(
        db, user, tournament_id
    ):
        raise HTTPException(status_code=403, detail="Not allowed")

    tp.dropped = True
    await db.commit()
    await manager.broadcast(
        str(tournament_id), "player_dropped", {"tournament_player_id": str(tp.id)}
    )
    return {"ok": True}


class AddCubeRequest(PydanticBaseModel):
    cube_id: uuid.UUID


@router.post("/{tournament_id}/cubes", status_code=201)
async def add_cube_to_tournament(
    tournament_id: uuid.UUID,
    body: AddCubeRequest,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Tournament).where(Tournament.id == tournament_id))
    tournament = result.scalar_one_or_none()
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")

    cube_result = await db.execute(select(Cube).where(Cube.id == body.cube_id))
    cube = cube_result.scalar_one_or_none()
    if not cube:
        raise HTTPException(status_code=404, detail="Cube not found")

    existing = await db.execute(
        select(TournamentCube).where(
            TournamentCube.tournament_id == tournament_id,
            TournamentCube.cube_id == body.cube_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Cube already in tournament")

    if tournament.is_casual:
        cube_count = await db.scalar(
            select(func.count()).where(TournamentCube.tournament_id == tournament_id)
        )
        if cube_count:
            raise HTTPException(status_code=400, detail="Casual-Turnier hat schon einen Cube")

    tc = TournamentCube(tournament_id=tournament_id, cube_id=body.cube_id, max_players=cube.max_players)
    db.add(tc)

    if tournament.is_casual:
        # A casual tournament has no voting: players who joined before this
        # cube (e.g. after a swap) get a NEUTRAL vote like at join time.
        await db.flush()
        tp_result = await db.execute(
            select(TournamentPlayer).where(TournamentPlayer.tournament_id == tournament_id)
        )
        for tp in tp_result.scalars().all():
            db.add(CubeVote(
                tournament_player_id=tp.id,
                tournament_cube_id=tc.id,
                vote=VoteType.NEUTRAL,
            ))

    await db.commit()
    return {"ok": True}


@router.get(
    "/{tournament_id}/pending-signups",
    response_model=list[PendingSignupInfo],
)
async def list_pending_signups(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(PendingSignup)
        .where(
            PendingSignup.tournament_id == tournament_id,
            PendingSignup.state == CONFIRMING,
            PendingSignup.expires_at > datetime.now(timezone.utc),
        )
        .order_by(PendingSignup.created_at)
    )
    return result.scalars().all()


@router.get("/{tournament_id}/waitlist", response_model=list[WaitlistEntry])
async def list_waitlist(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(PendingSignup)
        .where(
            PendingSignup.tournament_id == tournament_id,
            PendingSignup.state == WAITLISTED,
        )
        .order_by(PendingSignup.created_at)
    )
    return [
        WaitlistEntry(
            id=row.id,
            username=row.username,
            email=row.email,
            position=position,
            created_at=row.created_at,
        )
        for position, row in enumerate(result.scalars().all(), start=1)
    ]


@router.delete("/{tournament_id}/pending-signups/{pending_id}", status_code=204)
async def delete_pending_signup(
    tournament_id: uuid.UUID,
    pending_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    pending = await db.get(PendingSignup, pending_id)
    if pending is None or pending.tournament_id != tournament_id:
        raise HTTPException(status_code=404, detail="Pending signup not found")
    await db.delete(pending)
    await db.commit()
    return Response(status_code=204)


def _signup_settings_response(tournament: Tournament) -> SignupSettings:
    return SignupSettings(
        enabled=tournament.signup_flow_enabled,
        mail_address=tournament.mail_username,
        mail_host=tournament.mail_host,
        mail_port=tournament.mail_port,
        password_set=tournament.mail_password_enc is not None,
        confirm_expiry_hours=tournament.confirm_expiry_hours,
        capacity=tournament.capacity,
        payment_deadline_hours=tournament.payment_deadline_hours,
        last_chance_hours=tournament.last_chance_hours,
        subject=(
            tournament.completion_subject
            if tournament.completion_subject is not None
            else DEFAULT_COMPLETION_SUBJECT
        ),
        body=(
            tournament.completion_body
            if tournament.completion_body is not None
            else DEFAULT_COMPLETION_BODY
        ),
    )


def _apply_mail_account(
    tournament: Tournament,
    *,
    address: str | None,
    host: str | None,
    port: int | None,
    password: str | None,
) -> tuple[str | None, int | None, str | None, str | None]:
    """Validate the submitted mail account and return the candidate
    (host, port, username, password_enc) without changing the tournament."""
    password = password or None
    has_account_fields = address is not None or host is not None or port is not None
    if not has_account_fields:
        if password is not None:
            raise HTTPException(
                status_code=422,
                detail="Passwort: Ohne Mailadresse, Host und Port kann kein Passwort gespeichert werden",
            )
        return None, None, None, None
    if address is None:
        raise HTTPException(status_code=422, detail="address: Bitte Mailadresse angeben")
    if host is None:
        raise HTTPException(status_code=422, detail="host: Bitte Host angeben")
    if port is None:
        raise HTTPException(status_code=422, detail="port: Bitte Port angeben")
    parts = address.split("@")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise HTTPException(status_code=422, detail="address: Ungültige Mailadresse")
    if "://" in host or "/" in host or any(char.isspace() for char in host):
        raise HTTPException(status_code=422, detail="host: Ungültiger Host")
    if password is None and tournament.mail_password_enc is None:
        raise HTTPException(status_code=422, detail="password: Passwort erforderlich")
    moved = (host, port, address) != (
        tournament.mail_host, tournament.mail_port, tournament.mail_username
    )
    if password is None and moved:
        # The stored password belongs to the stored account: it is never
        # sent to another server or used for another address.
        raise HTTPException(
            status_code=422,
            detail="password: Bitte das Passwort neu eingeben, wenn sich Adresse, Host oder Port ändern",
        )
    password_enc = (
        encrypt_secret(password)
        if password is not None
        else tournament.mail_password_enc
    )
    return host, port, address, password_enc


@router.get("/{tournament_id}/signup-settings", response_model=SignupSettings)
async def get_signup_settings(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    return _signup_settings_response(tournament)


@router.put("/{tournament_id}/signup-settings", response_model=SignupSettings)
async def update_signup_settings(
    tournament_id: uuid.UUID,
    body: SignupSettingsUpdate,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    if not body.enabled:
        tournament.signup_flow_enabled = False
        await db.commit()
        return _signup_settings_response(tournament)

    mail_host, mail_port, mail_username, mail_password_enc = _apply_mail_account(
        tournament,
        address=body.mail_address,
        host=body.mail_host,
        port=body.mail_port,
        password=body.password,
    )
    if mail_host is None or mail_port is None or mail_username is None:
        raise HTTPException(
            status_code=422, detail="signup_flow_enabled: erst Mailkonto einrichten"
        )
    expiry = (
        body.confirm_expiry_hours
        if body.confirm_expiry_hours is not None
        else tournament.confirm_expiry_hours
    )
    last_chance = (
        body.last_chance_hours
        if body.last_chance_hours is not None
        else tournament.last_chance_hours
    )
    if not 1 <= last_chance < expiry:
        raise HTTPException(
            status_code=422,
            detail="signup_flow_enabled: Letzte-Chance-Mail muss kürzer sein als die Link-Gültigkeit",
        )
    deadline = (
        body.payment_deadline_hours
        if "payment_deadline_hours" in body.model_fields_set
        else tournament.payment_deadline_hours
    )
    if deadline is None:
        raise HTTPException(
            status_code=422, detail="signup_flow_enabled: erst Zahlungsfrist setzen"
        )
    capacity = (
        body.capacity if "capacity" in body.model_fields_set else tournament.capacity
    )
    subject = (
        body.subject
        if body.subject is not None
        else (
            tournament.completion_subject
            if tournament.completion_subject is not None
            else DEFAULT_COMPLETION_SUBJECT
        )
    )
    body_text = (
        body.body
        if body.body is not None
        else (
            tournament.completion_body
            if tournament.completion_body is not None
            else DEFAULT_COMPLETION_BODY
        )
    )
    if not subject or not body_text:
        raise HTTPException(
            status_code=422, detail="signup_flow_enabled: erst Bestätigungsmail setzen"
        )
    if PAYMENT_DETAILS_MARKER in subject or PAYMENT_DETAILS_MARKER in body_text:
        raise HTTPException(
            status_code=422,
            detail=f"{PAYMENT_DETAILS_MARKER}: durch echte Zahlungsdaten ersetzen",
        )

    tournament.signup_flow_enabled = True
    tournament.mail_host = mail_host
    tournament.mail_port = mail_port
    tournament.mail_username = mail_username
    tournament.mail_password_enc = mail_password_enc
    tournament.confirm_expiry_hours = expiry
    tournament.last_chance_hours = last_chance
    tournament.capacity = capacity
    tournament.payment_deadline_hours = deadline
    tournament.completion_subject = subject
    tournament.completion_body = body_text
    await ensure_locked_questions(db, tournament)
    await db.commit()
    return _signup_settings_response(tournament)


def payment_state(
    tournament: Tournament, tp: TournamentPlayer, now: datetime
) -> tuple[datetime | None, bool, bool]:
    """(latest deadline, overdue, overoverdue) for one player row."""
    original = (
        tp.confirmed_at + timedelta(hours=tournament.payment_deadline_hours)
        if tp.confirmed_at is not None and tournament.payment_deadline_hours is not None
        else None
    )
    deadline = tp.payment_reminder_deadline or original
    overdue = (
        tournament.signup_flow_enabled
        and not tp.paid
        and not tp.dropped
        and original is not None
        and now > original
    )
    overoverdue = (
        overdue
        and tp.payment_reminder_deadline is not None
        and now > tp.payment_reminder_deadline
    )
    return deadline, overdue, overoverdue


@router.get("/{tournament_id}/payment-status", response_model=list[PaymentStatusEntry])
async def get_payment_status(
    tournament_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(TournamentPlayer, User)
        .join(User, User.id == TournamentPlayer.user_id)
        .where(TournamentPlayer.tournament_id == tournament_id)
        .order_by(TournamentPlayer.created_at)
    )
    entries = []
    for tp, player_user in result.all():
        deadline, overdue, overoverdue = payment_state(tournament, tp, now)
        entries.append(
            PaymentStatusEntry(
                tp_id=tp.id,
                username=player_user.username,
                paid=tp.paid,
                confirmed_at=tp.confirmed_at,
                overdue=overdue,
                overoverdue=overoverdue,
                deadline=deadline,
            )
        )
    return entries


@router.patch("/{tournament_id}/players/{tp_id}/paid", response_model=PaidUpdate)
async def set_player_paid(
    tournament_id: uuid.UUID,
    tp_id: uuid.UUID,
    body: PaidUpdate,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tp = await db.scalar(
        select(TournamentPlayer).where(
            TournamentPlayer.id == tp_id,
            TournamentPlayer.tournament_id == tournament_id,
        )
    )
    if tp is None:
        raise HTTPException(status_code=404, detail="Player not found")
    tp.paid = body.paid
    await db.commit()
    return PaidUpdate(paid=tp.paid)


@router.post("/{tournament_id}/payment-reminder", response_model=PaymentReminderResult)
async def send_payment_reminder(
    tournament_id: uuid.UUID,
    body: PaymentReminderRequest,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    tournament = await db.get(Tournament, tournament_id)
    if not tournament:
        raise HTTPException(status_code=404, detail="Tournament not found")
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(TournamentPlayer, User)
        .join(User, User.id == TournamentPlayer.user_id)
        .where(TournamentPlayer.tournament_id == tournament_id)
        .order_by(TournamentPlayer.created_at)
    )
    sent = 0
    failed: list[PaymentReminderFailure] = []
    for tp, player_user in result.all():
        _, overdue, overoverdue = payment_state(tournament, tp, now)
        email = player_user.email
        if not (overdue or overoverdue) or not email:
            continue
        pay_deadline = now + timedelta(hours=body.deadline_hours)
        amount = await amount_answer_for_player(db, tournament_id, tp.id)
        try:
            await mail.send_completion(
                tournament,
                to=email,
                username=player_user.username,
                amount=amount,
                pay_deadline=pay_deadline,
            )
        except RuntimeError:
            failed.append(
                PaymentReminderFailure(
                    username=player_user.username, email=email
                )
            )
            continue
        tp.payment_reminder_deadline = pay_deadline
        sent += 1
    await db.commit()
    return PaymentReminderResult(sent=sent, failed=failed)


@router.delete("/{tournament_id}/cubes/{cube_id}", status_code=204)
async def remove_cube_from_tournament(
    tournament_id: uuid.UUID,
    cube_id: uuid.UUID,
    user: User = Depends(require_tournament_manager),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(TournamentCube).where(
            TournamentCube.tournament_id == tournament_id,
            TournamentCube.cube_id == cube_id,
        )
    )
    tc = result.scalar_one_or_none()
    if not tc:
        raise HTTPException(status_code=404, detail="Cube not in tournament")
    await db.delete(tc)
    await db.commit()
