import pytest
from httpx import AsyncClient

from tests.casual_helpers import admin_headers, make_casual, make_cube
from tests.conftest import NAMES, PW

pytestmark = pytest.mark.asyncio

QUESTIONS = ["Welchen Cube bringst du mit?", "Brauchst du ein Leihdeck?"]
MISSING = "Bitte alle Anmeldefragen beantworten"


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _tournament(client: AsyncClient, ah: dict) -> dict:
    cube = await make_cube(client, ah, "Signup Cube")
    resp = await client.post(
        "/tournaments", json={"name": "Signup", "cube_ids": [cube]}, headers=ah
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _set_questions(client: AsyncClient, ah: dict, tid: str, texts: list[str]) -> list[dict]:
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions", json={"questions": texts}, headers=ah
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
    return resp.json()["access_token"]


def _answers(questions: list[dict], texts: list[str]) -> list[dict]:
    return [
        {"question_id": question["id"], "text": text}
        for question, text in zip(questions, texts)
    ]


async def test_questions_are_listed_for_managers_and_joiners(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    await _set_questions(client, ah, tournament["id"], QUESTIONS)

    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert [q["text"] for q in detail.json()["signup_questions"]] == QUESTIONS

    public = await client.get(
        "/tournaments/join-questions", params={"join_code": tournament["join_code"]}
    )
    assert public.status_code == 200, public.text
    assert [q["text"] for q in public.json()] == QUESTIONS


async def test_setting_questions_replaces_the_old_list(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    await _set_questions(client, ah, tournament["id"], QUESTIONS)

    questions = await _set_questions(client, ah, tournament["id"], ["Alter?"])

    assert [q["text"] for q in questions] == ["Alter?"]
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert [q["text"] for q in detail.json()["signup_questions"]] == ["Alter?"]


async def test_join_without_answers_is_rejected(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    await _set_questions(client, ah, tournament["id"], QUESTIONS)

    resp = await client.post(
        "/tournaments/join",
        json={"join_code": tournament["join_code"], "username": "ohne", "password": PW, **NAMES},
    )

    assert resp.status_code == 422
    assert resp.json()["detail"] == MISSING
    detail = await client.get(f"/tournaments/{tournament['id']}")
    assert detail.json()["player_count"] == 0


async def test_join_records_the_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(client, ah, tournament["id"], QUESTIONS)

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
        {"question": QUESTIONS[0], "text": "Mein Cube"},
        {"question": QUESTIONS[1], "text": "Ja"},
    ]

    # A player may not read the answers of the others.
    denied = await client.get(
        f"/tournaments/{tournament['id']}/signup-answers", headers=_bearer(token)
    )
    assert denied.status_code == 403


async def test_guest_signup_via_link_requires_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tid = await make_casual(client, ah, await make_cube(client, ah))
    questions = await _set_questions(client, ah, tid, ["Womit spielst du?"])
    token = (await client.get(f"/tournaments/{tid}/join-link", headers=ah)).json()["join_token"]

    info = await client.get(f"/join-links/{token}")
    assert [q["text"] for q in info.json()["signup_questions"]] == ["Womit spielst du?"]

    without = await client.post(f"/join-links/{token}/guests", json={"username": "gast"})
    assert without.status_code == 422

    with_answers = await client.post(
        f"/join-links/{token}/guests",
        json={"username": "gast", "answers": _answers(questions, ["Burn"])},
    )
    assert with_answers.status_code == 201, with_answers.text


async def test_logged_in_join_via_link_records_answers(client: AsyncClient):
    ah = await admin_headers(client)
    tournament = await _tournament(client, ah)
    questions = await _set_questions(client, ah, tournament["id"], QUESTIONS)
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
    assert [a["text"] for a in entry["answers"]] == ["A", "B"]
