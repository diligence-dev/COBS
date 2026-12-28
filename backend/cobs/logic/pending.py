from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.jwt import hash_password, verify_password
from cobs.logic import mail, waitlist
from cobs.logic.players import (
    NAME_TAKEN_IN_TOURNAMENT,
    name_taken_in_tournament,
    signup_questions,
    validate_answers,
)
from cobs.logic.signup_links import (
    normalize_email,
    pending_id_from_token,
    signup_token,
    token_matches,
)
from cobs.models.pending import CONFIRMING, WAITLISTED, PendingSignup
from cobs.models.tournament import Tournament
from cobs.models.user import User
from cobs.routes.auth import find_user_by_login_name, validate_new_account

CONFIRMATION_FAILED = (
    "Die Mail konnte nicht verschickt werden. "
    "Deine Anmeldung wurde nicht gespeichert."
)


async def delete_expired(db: AsyncSession) -> int:
    """Remove expired confirming signups."""
    now = datetime.now(timezone.utc)
    result = await db.execute(
        delete(PendingSignup).where(
            PendingSignup.expires_at < now,
            PendingSignup.state == CONFIRMING,
        )
    )
    return result.rowcount


async def load_pending_by_token(db: AsyncSession, token: str) -> PendingSignup:
    pending_id = pending_id_from_token(token)
    if pending_id is None:
        raise HTTPException(status_code=404, detail="Link ungültig")
    pending = await db.get(PendingSignup, pending_id)
    if pending is None or not token_matches(token, pending):
        raise HTTPException(status_code=404, detail="Link ungültig")
    return pending


def confirmed_with(user: User | None, email: str | None) -> bool:
    """True when the user is confirmed and the submitted address matches."""
    if user is None or user.email_confirmed_at is None:
        return False
    return normalize_email(user.email or "") == normalize_email(email or "")


async def start_pending(
    db: AsyncSession,
    tournament: Tournament,
    *,
    username: str,
    password: str = "",
    first_name: str | None,
    last_name: str | None,
    email: str | None,
    answers: list,
    user: User | None = None,
) -> PendingSignup:
    """Stage a signup, reserve the name and send a confirmation or waitlist mail.

    `user` is the authenticated account for logged-in join paths; a public
    caller passes its password instead. Only flushes; the caller commits. On
    mail failure the transaction is rolled back and nothing is left behind.
    """
    # Harmless superset: the spec only requires expiring this event's rows.
    await delete_expired(db)

    if await name_taken_in_tournament(db, tournament.id, username):
        raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)

    # Resolve the account without creating anything.
    authenticated = user is not None
    if user is None:
        user = await find_user_by_login_name(db, username)
    if user is not None:
        if not authenticated and not verify_password(password, user.password_hash):
            raise HTTPException(status_code=401, detail="Invalid password")
        user_id = user.id
        password_hash = user.password_hash
    else:
        await validate_new_account(db, username, password, first_name, last_name)
        user_id = None
        password_hash = hash_password(password)

    username_key = username.strip().lower()
    existing = await db.scalar(
        select(PendingSignup).where(
            PendingSignup.tournament_id == tournament.id,
            PendingSignup.username_key == username_key,
        )
    )

    if existing is not None:
        if not authenticated and not verify_password(password, existing.password_hash):
            raise HTTPException(status_code=409, detail=NAME_TAKEN_IN_TOURNAMENT)

    normalized_email = normalize_email(email or "")
    if "@" not in normalized_email:
        raise HTTPException(
            status_code=422, detail="email: Bitte Mailadresse angeben"
        )

    questions = await signup_questions(db, tournament.id)
    validated = validate_answers(questions, answers)
    serialized = [
        {"question_id": str(answer.question_id), "text": answer.text}
        for answer in validated
    ]

    tournament = await db.scalar(
        select(Tournament).where(Tournament.id == tournament.id).with_for_update()
    )
    waitlisted = tournament.capacity is not None and not await waitlist.seat_free(
        db, tournament
    )

    if existing is not None:
        row = existing
    else:
        deadline = datetime.now(timezone.utc) + timedelta(
            hours=tournament.confirm_expiry_hours
        )
        row = PendingSignup(
            tournament_id=tournament.id,
            username_key=username_key,
            state=WAITLISTED if waitlisted else CONFIRMING,
            expires_at=None if waitlisted else deadline,
        )
        db.add(row)

    row.user_id = user_id
    row.username = username.strip()
    row.password_hash = password_hash
    row.first_name = first_name
    row.last_name = last_name
    row.email = normalized_email
    row.answers = serialized

    await db.flush()

    try:
        if row.state == WAITLISTED:
            await mail.send_waitlisted(
                tournament, to=row.email, username=row.username
            )
        else:
            token = signup_token(row.id, row.email)
            await mail.send_confirmation(
                tournament,
                to=row.email,
                username=row.username,
                token=token,
                expires_at=row.expires_at,
            )
    except RuntimeError:
        await db.rollback()
        raise HTTPException(status_code=502, detail=CONFIRMATION_FAILED)

    return row
