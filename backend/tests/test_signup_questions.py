import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from cobs.models.tournament import SignupAnswer

from tests.casual_helpers import admin_headers, make_casual, make_cube
from tests.conftest import NAMES, PW

pytestmark = pytest.mark.asyncio

MISSING = "Bitte alle Anmeldefragen beantworten"
# The fields of a question as the API reports them, without the id.
FIELDS = (
    "kind",
    "text_de",
    "text_en",
    "help_de",
    "help_en",
    "required",
    "options",
)


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def q(text_de: str = "Frage", text_en: str = "Question", **kw) -> dict:
    return {
        "kind": "text",
        "text_de": text_de,
        "text_en": text_en,
        "help_de": "",
        "help_en": "",
        "required": True,
        "options": [],
        **kw,
    }


async def _tournament(client: AsyncClient, ah: dict) -> dict:
    cube = await make_cube(client, ah, "Signup Cube")
    resp = await client.post(
        "/tournaments", json={"name": "Signup", "cube_ids": [cube]}, headers=ah
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _set_questions(
    client: AsyncClient,
    ah: dict,
    tid: str,
    questions: list[dict],
    delete_answered: bool = False,
) -> list[dict]:
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": questions, "delete_answered": delete_answered},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _join(
    client: AsyncClient, join_code: str, username: str, answers: list[dict] | None = None
) -> str:
    body = {"join_code": join_code, "username": username, "password": PW, **NAMES}
    if answers is not None:
        body["answers"] = answers
    resp = await client.post("/tournaments/join", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def _answers(questions: list[dict], texts: list[str]) -> list[dict]:
    return [
        {"question_id": question["id"], "text": text}
        for question, text in zip(questions, texts)
    ]


def _fields(question: dict) -> dict:
    return {key: question[key] for key in FIELDS}


async def test_questions_expose_all_fields(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    questions = await _set_questions(
        client,
        ah,
        tournament["id"],
        [
            q(
                "E-Mail?",
                "E-mail?",
                kind="email",
                help_de="Nur für den Notfall",
                help_en="For emergencies only",
                required=False,
            ),
            q(
                "Zustimmung?",
                "Consent?",
                kind="checkboxes",
                options=[{"de": "Ja", "en": "Yes"}, {"de": "Nein", "en": "No"}],
            ),
            q("Nur Deutsch", ""),
        ],
    )

    expected = [
        q(
            "E-Mail?",
            "E-mail?",
            kind="email",
            help_de="Nur für den Notfall",
            help_en="For emergencies only",
            required=False,
        ),
        q(
            "Zustimmung?",
            "Consent?",
            kind="checkboxes",
            options=[{"de": "Ja", "en": "Yes"}, {"de": "Nein", "en": "No"}],
        ),
        q("Nur Deutsch", ""),
    ]
    assert [_fields(question) for question in questions] == expected

    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert [_fields(question) for question in detail.json()["signup_questions"]] == expected

    public = await client.get(
        "/tournaments/join-questions", params={"join_code": tournament["join_code"]}
    )
    assert public.status_code == 200, public.text
    assert [_fields(question) for question in public.json()["questions"]] == expected


async def test_question_texts_are_stripped(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    [question] = await _set_questions(
        client, ah, tournament["id"], [q("  Frage  ", "  Question  ")]
    )

    assert (question["text_de"], question["text_en"]) == ("Frage", "Question")


async def test_setting_questions_replaces_the_old_list(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    await _set_questions(client, ah, tournament["id"], [q("Frage 1", "Question 1")])

    questions = await _set_questions(
        client, ah, tournament["id"], [q("Alter?", "Age?")]
    )

    assert [_fields(question) for question in questions] == [q("Alter?", "Age?")]
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert [question["text_de"] for question in detail.json()["signup_questions"]] == [
        "Alter?"
    ]


@pytest.mark.parametrize("answer", [None, "", "   "])
async def test_required_question_needs_a_nonblank_answer(
    client: AsyncClient, answer: str | None
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(client, ah, tournament["id"], [q()])

    body = {"join_code": tournament["join_code"], "username": "ohne", "password": PW, **NAMES}
    if answer is not None:
        body["answers"] = _answers(questions, [answer])
    resp = await client.post("/tournaments/join", json=body)

    assert resp.status_code == 422
    assert resp.json()["detail"] == MISSING
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 0


async def test_optional_question_may_be_omitted_or_blank(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(
        client, ah, tournament["id"], [q("Kumpel?", "Buddy?", required=False)]
    )

    await _join(client, tournament["join_code"], "ohne")
    await _join(client, tournament["join_code"], "leer", _answers(questions, ["   "]))

    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 2
    answers = await client.get(
        f"/tournaments/{tournament['id']}/signup-answers", headers=ah
    )
    assert answers.status_code == 200, answers.text
    assert answers.json() == []


async def test_join_records_the_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(
        client,
        ah,
        tournament["id"],
        [q("Welchen Cube bringst du mit?", "Which cube do you bring?"), q("Leihdeck?", "Loan deck?")],
    )

    token = await _join(
        client,
        tournament["join_code"],
        "antwortend",
        _answers(questions, ["Mein Cube", "Ja"]),
    )

    resp = await client.get(f"/tournaments/{tournament['id']}/signup-answers", headers=ah)
    assert resp.status_code == 200, resp.text
    [entry] = resp.json()
    assert entry["username"] == "antwortend"
    assert entry["answers"] == [
        {
            "question_id": questions[0]["id"],
            "question_de": "Welchen Cube bringst du mit?",
            "question_en": "Which cube do you bring?",
            "text": "Mein Cube",
        },
        {
            "question_id": questions[1]["id"],
            "question_de": "Leihdeck?",
            "question_en": "Loan deck?",
            "text": "Ja",
        },
    ]

    # A player may not read the answers of the others.
    denied = await client.get(
        f"/tournaments/{tournament['id']}/signup-answers", headers=_bearer(token)
    )
    assert denied.status_code == 403


async def test_checkbox_and_email_answers_round_trip_unchanged(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(
        client,
        ah,
        tournament["id"],
        [
            q(
                "Zustimmung?",
                "Consent?",
                kind="checkboxes",
                options=[{"de": "Ich stimme zu", "en": "Yes, i consent"}],
            ),
            q("E-Mail", "E-mail", kind="email", required=False),
        ],
    )

    await _join(
        client,
        tournament["join_code"],
        "kästchen",
        [
            {"question_id": questions[0]["id"], "options": [0]},
            {"question_id": questions[1]["id"], "text": "max@example.org"},
        ],
    )

    answers = await client.get(
        f"/tournaments/{tournament['id']}/signup-answers", headers=ah
    )
    [entry] = answers.json()
    assert [answer["text"] for answer in entry["answers"]] == [
        "Yes, i consent",
        "max@example.org",
    ]


async def test_guest_signup_via_link_requires_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tid = await make_casual(client, ah, await make_cube(client, ah))
    questions = await _set_questions(
        client, ah, tid, [q("Womit spielst du?", "What do you play with?")]
    )
    token = (await client.get(f"/tournaments/{tid}/join-link", headers=ah)).json()[
        "join_token"
    ]

    info = await client.get(f"/join-links/{token}")
    assert [question["text_de"] for question in info.json()["signup_questions"]] == [
        "Womit spielst du?"
    ]

    without = await client.post(f"/join-links/{token}/guests", json={"username": "gast"})
    assert without.status_code == 422

    with_answers = await client.post(
        f"/join-links/{token}/guests",
        json={"username": "gast", "answers": _answers(questions, ["Burn"])},
    )
    assert with_answers.status_code == 201, with_answers.text

    answers = await client.get(f"/tournaments/{tid}/signup-answers", headers=ah)
    [entry] = answers.json()
    assert [answer["text"] for answer in entry["answers"]] == ["Burn"]


async def test_logged_in_join_via_link_records_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(
        client,
        ah,
        tournament["id"],
        [q("Frage A", "Question A"), q("Frage B", "Question B")],
    )
    token = (await client.get(f"/tournaments/{tournament['id']}/join-link", headers=ah)).json()[
        "join_token"
    ]
    register = await client.post(
        "/auth/register", json={"username": "eingeloggt", "password": PW, **NAMES}
    )
    headers = _bearer(register.json()["access_token"])

    resp = await client.post(
        f"/join-links/{token}/me",
        json={"answers": _answers(questions, ["A", "B"])},
        headers=headers,
    )

    assert resp.status_code == 200, resp.text
    answers = await client.get(f"/tournaments/{tournament['id']}/signup-answers", headers=ah)
    [entry] = answers.json()
    assert entry["username"] == "eingeloggt"
    assert [(a["question_de"], a["text"]) for a in entry["answers"]] == [
        ("Frage A", "A"),
        ("Frage B", "B"),
    ]


def _with_id(question: dict, **changes) -> dict:
    """A question from the API turned back into input, keeping its id."""
    return {**_fields(question), "id": question["id"], **changes}


async def _signup_answers(client: AsyncClient, ah: dict, tid: str) -> list[dict]:
    resp = await client.get(f"/tournaments/{tid}/signup-answers", headers=ah)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_resaving_questions_keeps_ids_and_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client, ah, tid, [q("Essen?", "Food?"), q("Alter?", "Age?")]
    )
    await _join(client, tournament["join_code"], "beide", _answers(questions, ["Pizza", "30"]))

    resaved = await _set_questions(
        client,
        ah,
        tid,
        [_with_id(questions[0], text_de="Lieblingsessen?"), _with_id(questions[1])],
    )

    assert [question["id"] for question in resaved] == [
        question["id"] for question in questions
    ]
    assert resaved[0]["text_de"] == "Lieblingsessen?"
    [entry] = await _signup_answers(client, ah, tid)
    assert [(a["question_id"], a["question_de"], a["text"]) for a in entry["answers"]] == [
        (questions[0]["id"], "Lieblingsessen?", "Pizza"),
        (questions[1]["id"], "Alter?", "30"),
    ]


async def test_resaving_twice_creates_no_duplicates(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(client, ah, tid, [q("Essen?", "Food?")])

    await _set_questions(client, ah, tid, [_with_id(questions[0])])
    again = await _set_questions(client, ah, tid, [_with_id(questions[0])])

    assert [question["id"] for question in again] == [questions[0]["id"]]
    detail = await client.get(f"/tournaments/{tid}")
    assert [question["id"] for question in detail.json()["signup_questions"]] == [
        questions[0]["id"]
    ]


async def test_removed_question_loses_only_its_answers(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client, ah, tid, [q("Essen?", "Food?"), q("Alter?", "Age?")]
    )
    await _join(client, tournament["join_code"], "beide", _answers(questions, ["Pizza", "30"]))

    await _set_questions(client, ah, tid, [_with_id(questions[1])], delete_answered=True)

    [entry] = await _signup_answers(client, ah, tid)
    assert [(a["question_id"], a["text"]) for a in entry["answers"]] == [
        (questions[1]["id"], "30")
    ]
    # The stored row is gone too, not only hidden by the join.
    stored = (await db_session.execute(select(SignupAnswer.text))).scalars().all()
    assert stored == ["30"]


async def test_new_question_without_id_is_added_between(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client, ah, tid, [q("Erste", "First"), q("Zweite", "Second")]
    )

    saved = await _set_questions(
        client,
        ah,
        tid,
        [_with_id(questions[0]), q("Neu", "New"), _with_id(questions[1])],
    )

    assert [question["text_de"] for question in saved] == ["Erste", "Neu", "Zweite"]
    assert saved[0]["id"] == questions[0]["id"]
    assert saved[2]["id"] == questions[1]["id"]
    assert saved[1]["id"] not in {question["id"] for question in questions}
    detail = await client.get(f"/tournaments/{tid}")
    assert [question["id"] for question in detail.json()["signup_questions"]] == [
        question["id"] for question in saved
    ]


async def test_unknown_or_foreign_id_becomes_a_new_question(client: AsyncClient):
    ah = await admin_headers(client)
    other = await _tournament(client, ah)
    cube = await make_cube(client, ah, "Other Cube")
    resp = await client.post(
        "/tournaments", json={"name": "Other", "cube_ids": [cube]}, headers=ah
    )
    assert resp.status_code == 201, resp.text
    tournament = resp.json()
    [foreign] = await _set_questions(client, ah, other["id"], [q("Fremd", "Foreign")])

    resp = await client.put(
        f"/tournaments/{tournament['id']}/signup-questions",
        json={
            "questions": [
                _with_id(foreign, text_de="Eigene"),
                {**q("Unbekannt", "Unknown"), "id": str(uuid.uuid4())},
            ]
        },
        headers=ah,
    )

    assert resp.status_code == 200, resp.text
    saved = resp.json()
    assert [question["text_de"] for question in saved] == ["Eigene", "Unbekannt"]
    assert foreign["id"] not in {question["id"] for question in saved}
    detail = await client.get(f"/tournaments/{other['id']}")
    [kept] = detail.json()["signup_questions"]
    assert (kept["id"], kept["text_de"]) == (foreign["id"], "Fremd")


async def test_duplicate_ids_are_rejected(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    [question] = await _set_questions(client, ah, tournament["id"], [q()])

    resp = await client.put(
        f"/tournaments/{tournament['id']}/signup-questions",
        json={"questions": [_with_id(question), _with_id(question)]},
        headers=ah,
    )

    assert resp.status_code == 422, resp.text
    assert "Frage doppelt gesendet" in resp.json()["detail"]


async def test_changing_kind_keeps_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(client, ah, tid, [q("Essen?", "Food?")])
    await _join(client, tournament["join_code"], "pizza", _answers(questions, ["Pizza"]))

    await _set_questions(
        client,
        ah,
        tid,
        [
            _with_id(
                questions[0], kind="checkboxes", options=[{"de": "Ja", "en": "Yes"}]
            )
        ],
    )

    [entry] = await _signup_answers(client, ah, tid)
    assert [a["text"] for a in entry["answers"]] == ["Pizza"]


async def test_renaming_an_option_keeps_stored_answer_text(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client,
        ah,
        tid,
        [q("Zustimmung?", "Consent?", kind="checkboxes", options=[{"de": "Ja", "en": "Yes"}])],
    )
    await _join(
        client, tournament["join_code"], "ja", [{"question_id": questions[0]["id"], "options": [0]}]
    )

    await _set_questions(
        client, ah, tid, [_with_id(questions[0], options=[{"de": "Ja", "en": "Yep"}])]
    )

    [entry] = await _signup_answers(client, ah, tid)
    assert [a["text"] for a in entry["answers"]] == ["Yes"]


async def _put_questions(client: AsyncClient, ah: dict, tid: str, questions: list[dict]):
    return await client.put(
        f"/tournaments/{tid}/signup-questions", json={"questions": questions}, headers=ah
    )


@pytest.mark.parametrize(
    "question, message",
    [
        (q(text_de="", text_en=""), "Frage braucht einen Text"),
        (q(kind="checkboxes", options=[]), "Auswahlfrage braucht mindestens eine Option"),
        (q(kind="checkboxes", options=[{"de": " ", "en": ""}]), "Option braucht einen Text"),
        (
            q(kind="checkboxes", options=[{"de": "Ja", "en": ""}, {"de": "", "en": "Ja"}]),
            "Optionen müssen sich unterscheiden",
        ),
        (q(help_de="x" * 2001), None),
        (q(kind="checkboxes", options=[{"de": "x" * 201, "en": ""}]), None),
    ],
)
async def test_unanswerable_questions_are_rejected(
    client: AsyncClient, question: dict, message: str | None
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    resp = await _put_questions(client, ah, tournament["id"], [question])

    assert resp.status_code == 422, resp.text
    if message is not None:
        assert message in resp.json()["detail"]
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["signup_questions"] == []


async def test_more_than_50_questions_or_options_are_rejected(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    too_many_questions = await _put_questions(
        client, ah, tournament["id"], [q(f"Frage {i}", f"Question {i}") for i in range(51)]
    )
    too_many_options = await _put_questions(
        client,
        ah,
        tournament["id"],
        [q(kind="checkboxes", options=[{"de": f"O{i}", "en": ""} for i in range(51)])],
    )

    assert too_many_questions.status_code == 422, too_many_questions.text
    assert too_many_options.status_code == 422, too_many_options.text
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["signup_questions"] == []


async def test_text_question_drops_its_options(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    [question] = await _set_questions(
        client, ah, tournament["id"], [q(kind="text", options=[{"de": "A", "en": "A"}])]
    )

    assert question["options"] == []
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["signup_questions"][0]["options"] == []


async def test_one_language_is_enough(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    [question] = await _set_questions(
        client,
        ah,
        tournament["id"],
        [q("Nur deutsch", "", kind="checkboxes", options=[{"de": "Ja", "en": ""}])],
    )

    assert (question["text_de"], question["text_en"]) == ("Nur deutsch", "")
    assert question["options"] == [{"de": "Ja", "en": ""}]


async def test_text_question_with_empty_options_is_saved(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)

    [question] = await _set_questions(
        client,
        ah,
        tournament["id"],
        [q(kind="text", options=[{"de": "", "en": ""}, {"de": "", "en": ""}])],
    )

    assert question["options"] == []


async def _post_join(client: AsyncClient, join_code: str, username: str, answers: list[dict]):
    body = {"join_code": join_code, "username": username, "password": PW, **NAMES}
    return await client.post("/tournaments/join", json={**body, "answers": answers})


async def test_oversized_answers_are_rejected(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    [question] = await _set_questions(client, ah, tournament["id"], [q()])

    too_long = await _post_join(
        client,
        tournament["join_code"],
        "lang",
        [{"question_id": question["id"], "text": "x" * 2001}],
    )
    too_many = await _post_join(
        client,
        tournament["join_code"],
        "viele",
        [{"question_id": question["id"], "text": "Pizza"}] * 51,
    )

    assert too_long.status_code == 422, too_long.text
    assert too_many.status_code == 422, too_many.text
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 0


async def test_invalid_email_does_not_create_a_player(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(
        client, ah, tournament["id"], [q("E-Mail", "E-mail", kind="email")]
    )

    resp = await _post_join(
        client, tournament["join_code"], "ohnemail", _answers(questions, ["max@"])
    )

    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"] == "Bitte eine gültige E-Mail-Adresse angeben"
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 0


@pytest.mark.parametrize("index", [-1, 2, 99])
async def test_unknown_option_does_not_create_a_player(client: AsyncClient, index: int):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    [question] = await _set_questions(
        client,
        ah,
        tournament["id"],
        [q(kind="checkboxes", options=[{"de": "Ja", "en": ""}, {"de": "Nein", "en": ""}])],
    )

    resp = await _post_join(
        client,
        tournament["join_code"],
        "falsch",
        [{"question_id": question["id"], "options": [index]}],
    )

    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"] == "Ungültige Auswahl"
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 0


async def test_checkbox_join_stores_labels(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    [question] = await _set_questions(
        client,
        ah,
        tournament["id"],
        [
            q(
                "Leihdeck?",
                "",
                kind="checkboxes",
                options=[{"de": "Ja", "en": ""}, {"de": "Nein", "en": ""}],
            )
        ],
    )

    await _join(
        client,
        tournament["join_code"],
        "nein",
        [{"question_id": question["id"], "options": [1]}],
    )

    [entry] = await _signup_answers(client, ah, tournament["id"])
    assert [a["text"] for a in entry["answers"]] == ["Nein"]


async def _casual_with_email_question(client: AsyncClient) -> tuple[dict, str, str, list[dict]]:
    ah = await admin_headers(client)
    tid = await make_casual(client, ah, await make_cube(client, ah))
    questions = await _set_questions(client, ah, tid, [q("E-Mail", "E-mail", kind="email")])
    token = (await client.get(f"/tournaments/{tid}/join-link", headers=ah)).json()[
        "join_token"
    ]
    return ah, tid, token, questions


async def test_guest_join_with_invalid_answer_leaves_no_guest(client: AsyncClient):
    _, tid, token, questions = await _casual_with_email_question(client)

    resp = await client.post(
        f"/join-links/{token}/guests",
        json={"username": "Gast", "answers": _answers(questions, ["max@"])},
    )

    assert resp.status_code == 422, resp.text
    detail = await client.get(f"/tournaments/{tid}")
    assert detail.json()["player_count"] == 0
    info = await client.get(f"/join-links/{token}")
    assert [g["username"] for g in info.json()["guests"]] == []

    retry = await client.post(
        f"/join-links/{token}/guests",
        json={"username": "Gast", "answers": _answers(questions, ["max@example.org"])},
    )
    assert retry.status_code == 201, retry.text


async def test_link_account_join_with_invalid_answer_creates_no_account(
    client: AsyncClient,
):
    _, tid, token, questions = await _casual_with_email_question(client)

    resp = await client.post(
        f"/join-links/{token}/account",
        json={
            "username": "Neu",
            "password": PW,
            **NAMES,
            "answers": _answers(questions, ["max@"]),
        },
    )

    assert resp.status_code == 422, resp.text
    detail = await client.get(f"/tournaments/{tid}")
    assert detail.json()["player_count"] == 0
    login = await client.post("/auth/login", json={"username": "Neu", "password": PW})
    assert login.status_code == 401


ANSWERED = "Frage mit Antworten würde gelöscht"


async def test_removing_an_answered_question_needs_the_flag(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client, ah, tid, [q("Essen?", "Food?"), q("Alter?", "Age?")]
    )
    await _join(client, tournament["join_code"], "beide", _answers(questions, ["Pizza", "30"]))
    body = {"questions": [_with_id(questions[1], text_de="Wie alt?")]}

    refused = await client.put(f"/tournaments/{tid}/signup-questions", json=body, headers=ah)

    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"] == ANSWERED
    detail = await client.get(f"/tournaments/{tid}")
    assert [
        (question["id"], question["text_de"])
        for question in detail.json()["signup_questions"]
    ] == [(questions[0]["id"], "Essen?"), (questions[1]["id"], "Alter?")]
    [entry] = await _signup_answers(client, ah, tid)
    assert [a["text"] for a in entry["answers"]] == ["Pizza", "30"]

    allowed = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={**body, "delete_answered": True},
        headers=ah,
    )

    assert allowed.status_code == 200, allowed.text
    [entry] = await _signup_answers(client, ah, tid)
    assert [(a["question_id"], a["question_de"], a["text"]) for a in entry["answers"]] == [
        (questions[1]["id"], "Wie alt?", "30")
    ]
    stored = (await db_session.execute(select(SignupAnswer.text))).scalars().all()
    assert stored == ["30"]


async def test_removing_an_unanswered_question_needs_no_flag(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    tid = tournament["id"]
    questions = await _set_questions(
        client, ah, tid, [q("Essen?", "Food?", required=False), q("Alter?", "Age?")]
    )
    await _join(client, tournament["join_code"], "nur_alter", _answers(questions[1:], ["30"]))

    saved = await _set_questions(client, ah, tid, [_with_id(questions[1])])

    assert [question["id"] for question in saved] == [questions[1]["id"]]


async def test_signup_questions_of_unknown_tournament_is_404(client: AsyncClient):
    ah = await admin_headers(client)

    resp = await client.put(
        f"/tournaments/{uuid.uuid4()}/signup-questions",
        json={"questions": [q()]},
        headers=ah,
    )

    assert resp.status_code == 404, resp.text
    assert resp.json()["detail"] == "Tournament not found"


async def test_signup_answers_of_unknown_tournament_is_404(client: AsyncClient):
    ah = await admin_headers(client)

    resp = await client.get(f"/tournaments/{uuid.uuid4()}/signup-answers", headers=ah)

    assert resp.status_code == 404, resp.text
    assert resp.json()["detail"] == "Tournament not found"
