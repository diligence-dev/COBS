import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.jwt import create_access_token
from cobs.database import get_db
from cobs.logic import mail
from cobs.logic.pending import load_pending_by_token
from cobs.logic.players import (
    add_player_to_tournament,
    broadcast_player_joined,
    registration_open,
)
from cobs.logic.signup_links import is_expired
from cobs.logic.signup_questions import amount_answer_for_player
from cobs.models.pending import PendingSignup
from cobs.models.tournament import Tournament, TournamentStatus
from cobs.models.user import User
from cobs.routes.auth import find_user_by_login_name
from cobs.schemas.signup import ConfirmResponse

router = APIRouter(tags=["signup-confirmations"])


NAME_NOW_TAKEN = "Name ist inzwischen vergeben"


async def _discard(db: AsyncSession, pending_id: uuid.UUID) -> None:
    """Drop a signup that can never be confirmed, so its name is free again."""
    await db.rollback()
    await db.execute(delete(PendingSignup).where(PendingSignup.id == pending_id))
    await db.commit()


@router.post("/signup-confirmations/{token}", response_model=ConfirmResponse)
async def confirm_signup(
    token: str,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    pending = await load_pending_by_token(db, token)
    pending_id = pending.id
    if pending.expires_at is None:
        raise HTTPException(status_code=404, detail="Link ungültig")
    if is_expired(pending.expires_at):
        await db.delete(pending)
        await db.commit()
        raise HTTPException(status_code=410, detail="Link ist abgelaufen")

    tournament = await db.get(Tournament, pending.tournament_id)
    if not await registration_open(db, tournament):
        await db.delete(pending)
        await db.commit()
        raise HTTPException(status_code=400, detail="Anmeldung ist geschlossen")

    now = datetime.now(timezone.utc)
    if pending.user_id is None:
        if await find_user_by_login_name(db, pending.username) is not None:
            # The name became an account while the mail was under way. Its
            # owner signs up again with the account's password.
            await _discard(db, pending_id)
            raise HTTPException(status_code=409, detail=NAME_NOW_TAKEN)
        user = User(
            username=pending.username,
            password_hash=pending.password_hash,
            first_name=pending.first_name,
            last_name=pending.last_name,
            email=pending.email,
            email_confirmed_at=now,
        )
        db.add(user)
    else:
        user = await db.get(User, pending.user_id)
        # The link stands for the password it was requested with: after a
        # password change it must not log anybody in.
        if user is None or user.password_hash != pending.password_hash:
            await _discard(db, pending_id)
            raise HTTPException(status_code=404, detail="Link ungültig")
        user.email = pending.email
        user.email_confirmed_at = now

    checked_texts = {
        uuid.UUID(answer["question_id"]): answer["text"] for answer in pending.answers
    }
    username = pending.username
    email = pending.email
    tournament_id = tournament.id
    amount = ""
    pay_deadline = None
    try:
        await db.flush()
        player, created = await add_player_to_tournament(
            db, tournament, user, [], checked_texts=checked_texts
        )
        if (
            created
            and tournament.signup_flow_enabled
            and tournament.payment_deadline_hours is not None
        ):
            amount = await amount_answer_for_player(db, tournament_id, player.id)
            pay_deadline = now + timedelta(hours=tournament.payment_deadline_hours)
        user_id = user.id
        await db.execute(delete(PendingSignup).where(PendingSignup.id == pending_id))
        await db.commit()
    except IntegrityError:
        # A second click, or the same name confirmed in parallel.
        await _discard(db, pending_id)
        raise HTTPException(status_code=409, detail=NAME_NOW_TAKEN)
    except HTTPException:
        # add_player_to_tournament rolled back: the name is taken in the tournament.
        await _discard(db, pending_id)
        raise
    if created:
        await broadcast_player_joined(tournament_id, player)
        voting = (
            tournament.signup_flow_enabled
            and tournament.status == TournamentStatus.VOTING
        )
        if tournament.signup_flow_enabled and (pay_deadline is not None or voting):
            background.add_task(
                mail.try_send_new_player_mails,
                tournament,
                to=email,
                username=username,
                amount=amount,
                pay_deadline=pay_deadline,
                voting=voting,
            )

    return ConfirmResponse(
        access_token=create_access_token(str(user_id)),
        user_id=user_id,
        tournament_id=tournament_id,
        email=email,
        completion_mail_sent=pay_deadline is not None,
    )
