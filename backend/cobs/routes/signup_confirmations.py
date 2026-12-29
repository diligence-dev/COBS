import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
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
from cobs.models.tournament import Tournament
from cobs.models.user import User
from cobs.schemas.signup import ConfirmResponse
from cobs.schemas.tournament import SignupAnswerInput

router = APIRouter(tags=["signup-confirmations"])

logger = logging.getLogger(__name__)


@router.post("/signup-confirmations/{token}", response_model=ConfirmResponse)
async def confirm_signup(token: str, db: AsyncSession = Depends(get_db)):
    pending = await load_pending_by_token(db, token)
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
        user = User(
            username=pending.username,
            password_hash=pending.password_hash,
            first_name=pending.first_name,
            last_name=pending.last_name,
            email=pending.email,
            email_confirmed_at=now,
        )
        db.add(user)
        await db.flush()
    else:
        user = await db.get(User, pending.user_id)
        user.email = pending.email
        user.email_confirmed_at = now

    answers = [
        SignupAnswerInput(question_id=answer["question_id"], text=answer["text"])
        for answer in pending.answers
    ]
    player, created = await add_player_to_tournament(db, tournament, user, answers)
    username = pending.username
    email = pending.email
    tournament_id = tournament.id
    await db.delete(pending)
    await db.commit()
    if created:
        await broadcast_player_joined(tournament_id, player)

    pay_deadline = None
    if tournament.payment_enabled and tournament.payment_deadline_days is not None:
        pay_deadline = now + timedelta(days=tournament.payment_deadline_days)
    try:
        await mail.send_completion(
            tournament, to=email, username=username, pay_deadline=pay_deadline
        )
    except Exception:
        logger.exception("completion mail could not be sent")

    return ConfirmResponse(
        access_token=create_access_token(str(user.id)),
        user_id=user.id,
        tournament_id=tournament_id,
    )
