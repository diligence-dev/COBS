import pytest
from httpx import AsyncClient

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
    client: AsyncClient, ah: dict, tid: str, questions: list[dict]
) -> list[dict]:
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions", json={"questions": questions}, headers=ah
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
        _answers(questions, ["Yes, i consent", "keine-adresse"]),
    )

    answers = await client.get(
        f"/tournaments/{tournament['id']}/signup-answers", headers=ah
    )
    [entry] = answers.json()
    assert [answer["text"] for answer in entry["answers"]] == [
        "Yes, i consent",
        "keine-adresse",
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
