"""Check endpoints: each way of joining can be tried before the signup questions.

A check applies the rules of its join, writes nothing and reports whether the
user is already a player (who then skips the questions)."""

import pytest
from httpx import AsyncClient

from tests.casual_helpers import add_account_players, admin_headers
from tests.conftest import NAMES, PW
from tests.test_join_links import (
    CLOSED,
    NAME_IS_ACCOUNT,
    NAME_TAKEN,
    _casual,
    _close_by_draft,
    _guest,
    _normal,
    _register,
    _token,
)
from tests.test_signup_questions import _set_questions, q

pytestmark = pytest.mark.asyncio

NEW = {"already_joined": False}
JOINED = {"already_joined": True}


def _account(code: str, username: str, password: str = PW) -> dict:
    return {"join_code": code, "username": username, "password": password, **NAMES}


async def _code(client: AsyncClient, tid: str) -> str:
    return (await client.get(f"/tournaments/{tid}")).json()["join_code"]


async def _players(client: AsyncClient, tid: str) -> list[dict]:
    return (await client.get(f"/tournaments/{tid}")).json()["players"]


# --- /tournaments/join-check ---------------------------------------------------


async def test_join_check_reports_new_and_existing_player(client: AsyncClient):
    ah = await admin_headers(client)
    _, code = await _normal(client, ah)

    r = await client.post("/tournaments/join-check", json=_account(code, "Max"))
    assert r.status_code == 200, r.text
    assert r.json() == NEW

    r = await client.post("/tournaments/join", json=_account(code, "Max"))
    assert r.status_code == 200, r.text

    r = await client.post("/tournaments/join-check", json=_account(code, "Max"))
    assert r.status_code == 200, r.text
    assert r.json() == JOINED


async def test_join_check_rejects_wrong_password(client: AsyncClient):
    ah = await admin_headers(client)
    _, code = await _normal(client, ah)
    await _register(client, "Max")

    r = await client.post(
        "/tournaments/join-check", json=_account(code, "Max", "falsch-123")
    )
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid password"


async def test_join_check_creates_nothing(client: AsyncClient):
    ah = await admin_headers(client)
    tid, code = await _normal(client, ah)

    r = await client.post("/tournaments/join-check", json=_account(code, "Max"))
    assert r.status_code == 200, r.text

    login = await client.post("/auth/login", json={"username": "Max", "password": PW})
    assert login.status_code == 401
    assert await _players(client, tid) == []


async def test_join_check_closed_casual_registration(client: AsyncClient):
    ah, tid, _ = await _casual(client)
    code = await _code(client, tid)
    await add_account_players(client, tid, 8)
    await _close_by_draft(client, ah, tid)

    r = await client.post("/tournaments/join-check", json=_account(code, "Neu"))
    assert r.status_code == 400
    assert r.json()["detail"] == CLOSED

    # Standard tournaments take late players, like /tournaments/join.
    normal_tid, normal_code = await _normal(client, ah)
    await add_account_players(client, normal_tid, 8)
    r = await client.patch(
        f"/tournaments/{normal_tid}", json={"status": "VOTING"}, headers=ah
    )
    assert r.status_code == 200
    r = await client.post(f"/tournaments/{normal_tid}/drafts", headers=ah)
    assert r.status_code == 201, r.text

    r = await client.post("/tournaments/join-check", json=_account(normal_code, "Neu"))
    assert r.status_code == 200, r.text
    assert r.json() == NEW


async def test_join_check_name_taken_by_guest(client: AsyncClient):
    _, tid, token = await _casual(client)
    code = await _code(client, tid)
    await _guest(client, token, "max")

    r = await client.post("/tournaments/join-check", json=_account(code, "Max"))
    assert r.status_code == 409
    assert r.json()["detail"] == NAME_TAKEN


# --- /tournaments/join-by-code-check ------------------------------------------


async def test_join_by_code_check_needs_login_and_reports(client: AsyncClient):
    ah = await admin_headers(client)
    tid, code = await _normal(client, ah)

    r = await client.post("/tournaments/join-by-code-check", json={"join_code": code})
    assert r.status_code == 401

    ph = await _register(client, "Konto")
    r = await client.post(
        "/tournaments/join-by-code-check", json={"join_code": code.lower()}, headers=ph
    )
    assert r.status_code == 200, r.text
    assert r.json() == NEW
    assert await _players(client, tid) == []

    r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ph)
    assert r.status_code == 200, r.text
    r = await client.post(
        "/tournaments/join-by-code-check", json={"join_code": code}, headers=ph
    )
    assert r.status_code == 200, r.text
    assert r.json() == JOINED

    r = await client.patch(f"/tournaments/{tid}", json={"status": "FINISHED"}, headers=ah)
    assert r.status_code == 200, r.text
    r = await client.post(
        "/tournaments/join-by-code-check", json={"join_code": code}, headers=ph
    )
    assert r.status_code == 400
    assert r.json()["detail"] == "Turnier ist beendet"


async def test_already_joined_survives_new_required_question(client: AsyncClient):
    ah = await admin_headers(client)
    tid, code = await _normal(client, ah)
    r = await client.post("/tournaments/join", json=_account(code, "Max"))
    assert r.status_code == 200, r.text
    ph = {"Authorization": f"Bearer {r.json()['access_token']}"}

    await _set_questions(client, ah, tid, [q()])

    r = await client.post("/tournaments/join-check", json=_account(code, "Max"))
    assert r.status_code == 200, r.text
    assert r.json() == JOINED
    r = await client.post(
        "/tournaments/join-by-code-check", json={"join_code": code}, headers=ph
    )
    assert r.status_code == 200, r.text
    assert r.json() == JOINED

    r = await client.post("/tournaments/join", json=_account(code, "Max"))
    assert r.status_code == 200, r.text
    r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ph)
    assert r.status_code == 200, r.text
    assert len(await _players(client, tid)) == 1


# --- /join-links/{token}/... --------------------------------------------------


async def test_link_guest_check(client: AsyncClient):
    ah, tid, token = await _casual(client)
    url = f"/join-links/{token}/guests/check"

    r = await client.post(url, json={"username": "Anna"})
    assert r.status_code == 200, r.text
    assert r.json() == NEW
    assert await _players(client, tid) == []
    assert (await client.get(f"/join-links/{token}")).json()["guests"] == []

    await _register(client, "Konto")
    r = await client.post(url, json={"username": "Konto"})
    assert r.status_code == 409
    assert r.json()["detail"] == NAME_IS_ACCOUNT

    await _guest(client, token, "Anna")
    r = await client.post(url, json={"username": "anna"})
    assert r.status_code == 409
    assert r.json()["detail"] == NAME_TAKEN

    for i in range(2, 9):
        await _guest(client, token, f"Gast {i}")
    await _close_by_draft(client, ah, tid)
    r = await client.post(url, json={"username": "Neu"})
    assert r.status_code == 400
    assert r.json()["detail"] == CLOSED

    normal_tid, _ = await _normal(client, ah)
    normal_token = await _token(client, ah, normal_tid)
    r = await client.post(
        f"/join-links/{normal_token}/guests/check", json={"username": "Neu"}
    )
    assert r.status_code == 400
    assert r.json()["detail"] == "Gäste nur in Casual-Turnieren"


async def test_link_account_check(client: AsyncClient):
    ah, tid, token = await _casual(client)
    url = f"/join-links/{token}/account/check"

    r = await client.post(url, json={"username": "Neu", "password": PW, **NAMES})
    assert r.status_code == 200, r.text
    assert r.json() == NEW
    login = await client.post("/auth/login", json={"username": "Neu", "password": PW})
    assert login.status_code == 401

    await add_account_players(client, tid, 8)
    r = await client.post(url, json={"username": "Spieler 1", "password": PW})
    assert r.status_code == 200, r.text
    assert r.json() == JOINED

    r = await client.post(url, json={"username": "Spieler 1", "password": "falsch-123"})
    assert r.status_code == 401

    await _close_by_draft(client, ah, tid)
    r = await client.post(url, json={"username": "Neu", "password": PW, **NAMES})
    assert r.status_code == 400
    assert r.json()["detail"] == CLOSED
    r = await client.post(url, json={"username": "Spieler 1", "password": PW})
    assert r.status_code == 200, r.text
    assert r.json() == JOINED


async def test_link_me_check(client: AsyncClient):
    ah, tid, token = await _casual(client)
    url = f"/join-links/{token}/me/check"

    r = await client.post(url)
    assert r.status_code == 401

    ph = await _register(client, "Konto")
    r = await client.post(url, headers=ph)
    assert r.status_code == 200, r.text
    assert r.json() == NEW
    assert await _players(client, tid) == []

    r = await client.post(f"/join-links/{token}/me", headers=ph)
    assert r.status_code == 200, r.text
    r = await client.post(url, headers=ph)
    assert r.status_code == 200, r.text
    assert r.json() == JOINED

    await add_account_players(client, tid, 7)
    await _close_by_draft(client, ah, tid)
    r = await client.post(url, headers=ph)
    assert r.status_code == 200, r.text
    assert r.json() == JOINED

    other = await _register(client, "Spät")
    r = await client.post(url, headers=other)
    assert r.status_code == 400
    assert r.json()["detail"] == CLOSED


async def test_checks_ignore_answers_and_store_none(client: AsyncClient):
    ah, tid, token = await _casual(client)
    code = await _code(client, tid)
    [question] = await _set_questions(
        client, ah, tid, [q("E-Mail", "E-mail", kind="email")]
    )
    invalid = [{"question_id": question["id"], "text": "max@"}]
    ph = await _register(client, "Konto")

    for url, body, headers in (
        ("/tournaments/join-check", _account(code, "Neu"), None),
        ("/tournaments/join-check", {**_account(code, "Neu"), "answers": invalid}, None),
        ("/tournaments/join-by-code-check", {"join_code": code}, ph),
        ("/tournaments/join-by-code-check", {"join_code": code, "answers": invalid}, ph),
        (f"/join-links/{token}/guests/check", {"username": "Gast"}, None),
        (f"/join-links/{token}/guests/check", {"username": "Gast", "answers": invalid}, None),
        (f"/join-links/{token}/account/check", {"username": "Neu", "password": PW, **NAMES}, None),
        (
            f"/join-links/{token}/account/check",
            {"username": "Neu", "password": PW, **NAMES, "answers": invalid},
            None,
        ),
        (f"/join-links/{token}/me/check", None, ph),
    ):
        r = await client.post(url, json=body, headers=headers)
        assert r.status_code == 200, (url, r.text)
        assert r.json() == NEW, url

    assert await _players(client, tid) == []
    r = await client.get(f"/tournaments/{tid}/signup-answers", headers=ah)
    assert r.status_code == 200, r.text
    assert r.json() == []
