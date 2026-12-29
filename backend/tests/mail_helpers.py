"""Shared setup for mail-confirmation tests."""

import uuid

from httpx import AsyncClient

from cobs.logic.secrets import encrypt_secret
from cobs.models.tournament import Tournament
from tests.conftest import PW, TestSession
from tests.casual_helpers import admin_headers


async def make_mail_tournament(
    client: AsyncClient,
    ah: dict,
    *,
    hours: int = 48,
    capacity: int | None = None,
    payment: bool = False,
) -> tuple[str, str]:
    """Create an event with mail settings, require_email on, two questions.

    capacity sets Tournament.capacity; payment also stores payment settings
    (deadline_days=7, fixed DE/EN texts) through the payment-settings PUT.
    Returns (tournament_id, join_token).
    """
    cube_resp = await client.post(
        "/cubes", json={"name": f"Mail Cube {uuid.uuid4().hex[:8]}"}, headers=ah
    )
    assert cube_resp.status_code == 201, cube_resp.text
    cube_id = cube_resp.json()["id"]

    tour_resp = await client.post(
        "/tournaments",
        json={"name": "Mail Tournament", "cube_ids": [cube_id]},
        headers=ah,
    )
    assert tour_resp.status_code == 201, tour_resp.text
    tournament_id = tour_resp.json()["id"]

    questions = [
        {"kind": "text", "text_de": "Q1 DE", "text_en": "Q1 EN", "required": False},
        {"kind": "text", "text_de": "Q2 DE", "text_en": "Q2 EN", "required": False},
    ]
    q_resp = await client.put(
        f"/tournaments/{tournament_id}/signup-questions",
        json={"questions": questions},
        headers=ah,
    )
    assert q_resp.status_code == 200, q_resp.text

    async with TestSession() as session:
        tournament = await session.get(Tournament, uuid.UUID(tournament_id))
        tournament.require_email = True
        tournament.mail_host = "smtp.example.com"
        tournament.mail_port = 465
        tournament.mail_username = "username@example.com"
        tournament.mail_password_enc = encrypt_secret("app-pw")
        tournament.confirm_expiry_hours = hours
        tournament.capacity = capacity
        await session.commit()

    if payment:
        pay_resp = await client.put(
            f"/tournaments/{tournament_id}/payment-settings",
            json={"enabled": True, "deadline_days": 7,
                  "info_de": "Überweise 10€ an den Verein.",
                  "info_en": "Transfer 10 EUR to the club."},
            headers=ah,
        )
        assert pay_resp.status_code == 200, pay_resp.text

    link_resp = await client.get(f"/tournaments/{tournament_id}/join-link", headers=ah)
    assert link_resp.status_code == 200, link_resp.text
    return tournament_id, link_resp.json()["join_token"]


def fake_mail(monkeypatch) -> dict[str, list]:
    """Replace send_confirmation, send_completion and send_waitlisted.

    Returns {"confirmations": [{"to", "username", "token"}],
    "completions": [{"to", "username", "pay_deadline"}],
    "waitlisted": [{"to", "username"}]}
    """
    from cobs.logic import mail as mail_module

    calls = {"confirmations": [], "completions": [], "waitlisted": []}

    async def send_confirmation(tournament, *, to, username, token, expires_at):
        calls["confirmations"].append(
            {"to": to, "username": username, "token": token, "expires_at": expires_at}
        )

    async def send_completion(tournament, *, to, username, pay_deadline=None):
        calls["completions"].append(
            {"to": to, "username": username, "pay_deadline": pay_deadline}
        )

    async def send_waitlisted(tournament, *, to, username):
        calls["waitlisted"].append({"to": to, "username": username})

    monkeypatch.setattr(mail_module, "send_confirmation", send_confirmation)
    monkeypatch.setattr(mail_module, "send_completion", send_completion)
    monkeypatch.setattr(mail_module, "send_waitlisted", send_waitlisted)
    return calls


async def staged(
    client: AsyncClient,
    tid: str,
    token: str,
    *,
    username: str = "Anna",
    password: str = PW,
    email: str = "anna@example.com",
) -> dict:
    """POST /join-links/{token}/account for a mail-enforced event; returns the body."""
    info = await client.get(f"/join-links/{token}")
    assert info.status_code == 200, info.text
    questions = info.json()["signup_questions"]
    answers = [{"question_id": q["id"], "text": "x"} for q in questions]

    r = await client.post(
        f"/join-links/{token}/account",
        json={
            "username": username,
            "password": password,
            "first_name": "A",
            "last_name": "B",
            "email": email,
            "answers": answers,
        },
    )
    assert r.status_code == 202, r.text
    return r.json()
