import uuid

import pytest
from fastapi import HTTPException

from cobs.logic.signup import (
    INVALID_EMAIL,
    INVALID_OPTION,
    MISSING_ANSWERS,
    answer_texts,
    option_label,
)
from cobs.models.tournament import SignupQuestion
from cobs.schemas.tournament import SignupAnswerInput

OPTIONS = [{"de": "A", "en": ""}, {"de": "Bee", "en": "B"}, {"de": "", "en": "C"}]


def question(kind: str = "text", required: bool = True, options=None) -> SignupQuestion:
    return SignupQuestion(
        id=uuid.uuid4(),
        kind=kind,
        text_de="Frage",
        text_en="Question",
        required=required,
        options=options or [],
    )


def answer(q: SignupQuestion, text: str = "", options=None) -> SignupAnswerInput:
    return SignupAnswerInput(question_id=q.id, text=text, options=options)


def raises(questions, answers) -> str:
    with pytest.raises(HTTPException) as info:
        answer_texts(questions, answers)
    assert info.value.status_code == 422
    return info.value.detail


def test_option_label_prefers_en_then_de():
    assert option_label({"de": "Ja", "en": "Yes"}) == "Yes"
    assert option_label({"de": "Ja", "en": ""}) == "Ja"


def test_text_answer_is_stripped_and_kept():
    q = question()
    assert answer_texts([q], [answer(q, "  Pizza ")]) == {q.id: "Pizza"}


def test_missing_required_raises_422():
    q = question()
    assert raises([q], []) == MISSING_ANSWERS
    assert raises([q], [answer(q, "   ")]) == MISSING_ANSWERS


def test_blank_optional_is_left_out():
    q = question(required=False)
    assert answer_texts([q], [answer(q, "  ")]) == {}
    assert answer_texts([q], []) == {}


@pytest.mark.parametrize("text", ["max@", "none", "a b@c.de", "max@example", "a@b@c.de"])
def test_email_must_look_like_an_address(text):
    q = question(kind="email")
    assert raises([q], [answer(q, text)]) == INVALID_EMAIL


def test_valid_email_is_kept():
    q = question(kind="email")
    assert answer_texts([q], [answer(q, " max@example.org ")]) == {q.id: "max@example.org"}


def test_email_longer_than_254_is_rejected():
    q = question(kind="email")
    address = "a" * 243 + "@example.org"  # 255 characters
    assert raises([q], [answer(q, address)]) == INVALID_EMAIL
    assert answer_texts([q], [answer(q, address[1:])]) == {q.id: address[1:]}


def test_optional_email_may_stay_empty():
    q = question(kind="email", required=False)
    assert answer_texts([q], [answer(q, "")]) == {}
    assert answer_texts([q], []) == {}


def test_optional_email_is_still_checked_when_given():
    q = question(kind="email", required=False)
    assert raises([q], [answer(q, "max@")]) == INVALID_EMAIL


def test_checkboxes_store_labels_in_option_order():
    q = question(kind="checkboxes", options=OPTIONS)
    assert answer_texts([q], [answer(q, options=[2, 0])]) == {q.id: "A, C"}


def test_checkbox_text_is_ignored():
    q = question(kind="checkboxes", options=OPTIONS)
    assert raises([q], [answer(q, "Hack", options=None)]) == MISSING_ANSWERS
    assert raises([q], [answer(q, "Hack", options=[])]) == MISSING_ANSWERS
    assert answer_texts([q], [answer(q, "Hack", options=[1])]) == {q.id: "B"}


def test_optional_checkboxes_may_stay_empty():
    q = question(kind="checkboxes", required=False, options=OPTIONS)
    assert answer_texts([q], [answer(q, options=[])]) == {}


@pytest.mark.parametrize("index", [-1, 3, 99])
def test_checkbox_index_out_of_range_raises(index):
    q = question(kind="checkboxes", options=OPTIONS)
    assert raises([q], [answer(q, options=[0, index])]) == INVALID_OPTION


def test_duplicate_indexes_count_once():
    q = question(kind="checkboxes", options=OPTIONS)
    assert answer_texts([q], [answer(q, options=[1, 1])]) == {q.id: "B"}


def test_unknown_question_is_ignored():
    q = question(required=False)
    stray = SignupAnswerInput(question_id=uuid.uuid4(), text="x", options=[99])
    assert answer_texts([q], [stray]) == {}


def test_last_answer_for_a_question_wins():
    q = question()
    assert answer_texts([q], [answer(q, "erst"), answer(q, "dann")]) == {q.id: "dann"}
