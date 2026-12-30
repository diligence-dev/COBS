"""Checking signup answers against their questions and turning them into stored text."""

import re
import uuid

from fastapi import HTTPException

from cobs.models.tournament import SignupQuestion
from cobs.schemas.tournament import SignupAnswerInput

MISSING_ANSWERS = "Bitte alle Anmeldefragen beantworten"
INVALID_EMAIL = "Bitte eine gültige E-Mail-Adresse angeben"
INVALID_OPTION = "Ungültige Auswahl"

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_EMAIL_LENGTH = 254


def option_label(option: dict) -> str:
    """The stored answer text of a checkbox option: en if set, else de."""
    return option.get("en") or option.get("de") or ""


def _checkbox_text(question: SignupQuestion, indexes: list[int] | None) -> str:
    options = question.options or []
    chosen = set(indexes or [])
    if any(index < 0 or index >= len(options) for index in chosen):
        raise HTTPException(status_code=422, detail=INVALID_OPTION)
    return ", ".join(option_label(options[index]) for index in sorted(chosen))


def answer_texts(
    questions: list[SignupQuestion], answers: list[SignupAnswerInput]
) -> dict[uuid.UUID, str]:
    """The text to store per answered question.

    Answers to unknown questions are ignored; for a repeated question the last
    answer counts. Blank optional answers are left out. Raises a 422 for a
    missing required answer, a malformed email or an unknown checkbox option.
    """
    by_question = {answer.question_id: answer for answer in answers}
    texts: dict[uuid.UUID, str] = {}
    for question in questions:
        answer = by_question.get(question.id)
        if question.kind == "checkboxes":
            text = _checkbox_text(question, answer.options if answer else None)
        else:
            text = answer.text if answer else ""
        if not text:
            if question.required:
                raise HTTPException(status_code=422, detail=MISSING_ANSWERS)
            continue
        if question.kind == "email" and (
            len(text) > MAX_EMAIL_LENGTH or not EMAIL_PATTERN.match(text)
        ):
            raise HTTPException(status_code=422, detail=INVALID_EMAIL)
        texts[question.id] = text
    return texts
