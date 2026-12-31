"""Locked signup questions: the email label and the contribution amount."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.models.tournament import (
    SignupAnswer,
    SignupQuestion,
    Tournament,
)

SYSTEM_EMAIL = "email"
SYSTEM_AMOUNT = "amount"

_EMAIL_DEFAULTS = {
    "kind": "email",
    "text_de": "Mailadresse",
    "text_en": "Mail address",
    "help_de": (
        "Darüber erreicht dich die Turnierleitung. "
        "Änderungen hier brauchen eine neue Bestätigung."
    ),
    "help_en": "The organizers reach you with this. Changing it needs a new confirmation.",
}
_AMOUNT_DEFAULTS = {
    "kind": "text",
    "text_de": "Beitrag",
    "text_en": "Contribution",
    "help_de": "",
    "help_en": "",
    "prefill": "25€",
}
_SYSTEM_KEYS = (SYSTEM_EMAIL, SYSTEM_AMOUNT)


async def all_questions(
    db: AsyncSession, tournament_id: uuid.UUID
) -> list[SignupQuestion]:
    result = await db.execute(
        select(SignupQuestion)
        .where(SignupQuestion.tournament_id == tournament_id)
        .order_by(SignupQuestion.position)
    )
    return list(result.scalars().all())


async def ensure_locked_questions(
    db: AsyncSession, tournament: Tournament
) -> None:
    questions = await all_questions(db, tournament.id)
    existing = {question.system_key: question for question in questions}
    locked = []
    for key, defaults in (
        (SYSTEM_EMAIL, _EMAIL_DEFAULTS),
        (SYSTEM_AMOUNT, _AMOUNT_DEFAULTS),
    ):
        question = existing.get(key)
        if question is None:
            question = SignupQuestion(
                tournament_id=tournament.id,
                system_key=key,
                text_de=defaults["text_de"],
                text_en=defaults["text_en"],
                help_de=defaults["help_de"],
                help_en=defaults["help_en"],
                prefill=defaults.get("prefill"),
            )
            db.add(question)
        question.kind = defaults["kind"]
        question.required = True
        question.options = []
        locked.append(question)
    regular = [
        question for question in questions if question.system_key not in _SYSTEM_KEYS
    ]
    for position, question in enumerate(locked + regular):
        question.position = position
    await db.flush()


async def visible_questions(
    db: AsyncSession, tournament: Tournament
) -> list[SignupQuestion]:
    if not tournament.signup_flow_enabled:
        return []
    return await all_questions(db, tournament.id)


async def answerable_questions(
    db: AsyncSession, tournament: Tournament
) -> list[SignupQuestion]:
    return [
        question
        for question in await visible_questions(db, tournament)
        if question.system_key != SYSTEM_EMAIL
    ]


async def amount_answer_for_player(
    db: AsyncSession,
    tournament_id: uuid.UUID,
    tournament_player_id: uuid.UUID,
) -> str:
    result = await db.execute(
        select(SignupAnswer.text)
        .join(SignupQuestion, SignupQuestion.id == SignupAnswer.question_id)
        .where(
            SignupQuestion.tournament_id == tournament_id,
            SignupQuestion.system_key == SYSTEM_AMOUNT,
            SignupAnswer.tournament_player_id == tournament_player_id,
        )
    )
    return result.scalar_one_or_none() or ""


def question_by_key(
    questions: list[SignupQuestion], key: str
) -> SignupQuestion | None:
    return next(
        (question for question in questions if question.system_key == key), None
    )
