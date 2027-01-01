"""Shared setup for mail-confirmation tests."""

import uuid

from httpx import AsyncClient

from cobs.logic.mail_text import (
    DEFAULT_COMPLETION_BODY,
    DEFAULT_COMPLETION_SUBJECT,
    PAYMENT_DETAILS_MARKER,
)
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
    enabled: bool = True,
) -> tuple[str, str]:
    """Create an event with signup settings and two regular questions.

    enabled=True enables the full signup flow through PUT /signup-settings with
    a valid template ("Bank: Test", payment_deadline_hours=168, mail account).
    enabled=False leaves the flag off for legacy joins.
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

    if enabled:
        settings_resp = await client.put(
            f"/tournaments/{tournament_id}/signup-settings",
            json={
                "enabled": True,
                "mail_address": "username@example.com",
                "mail_host": "smtp.example.com",
                "mail_port": 465,
                "password": "app-pw",
                "confirm_expiry_hours": hours,
                "capacity": capacity,
                "payment_deadline_hours": 168,
                "last_chance_hours": max(1, min(6, hours - 1)),
                "subject": DEFAULT_COMPLETION_SUBJECT,
                "body": DEFAULT_COMPLETION_BODY.replace(
                    PAYMENT_DETAILS_MARKER, "Bank: Test"
                ),
            },
            headers=ah,
        )
        assert settings_resp.status_code == 200, settings_resp.text
    else:
        async with TestSession() as session:
            tournament = await session.get(Tournament, uuid.UUID(tournament_id))
            tournament.signup_flow_enabled = False
            tournament.mail_host = "smtp.example.com"
            tournament.mail_port = 465
            tournament.mail_username = "username@example.com"
            tournament.mail_password_enc = encrypt_secret("app-pw")
            tournament.confirm_expiry_hours = hours
            tournament.capacity = capacity
            tournament.last_chance_hours = max(1, min(6, hours - 1))
            await session.commit()

    link_resp = await client.get(f"/tournaments/{tournament_id}/join-link", headers=ah)
    assert link_resp.status_code == 200, link_resp.text
    return tournament_id, link_resp.json()["join_token"]


def fake_mail(monkeypatch) -> dict[str, list]:
    """Replace send_confirmation, send_completion, send_waitlisted and send_voting.

    Returns {"confirmations": [{"to", "username", "token", "expires_at"}],
    "completions": [{"to", "username", "amount", "pay_deadline"}],
    "waitlisted": [{"to", "username"}],
    "voting": [{"to", "username"}],
    "order": [("completion"|"voting"|"waitlisted"|"confirmation", to)]}
    """
    from cobs.logic import mail as mail_module

    calls = {
        "confirmations": [],
        "completions": [],
        "waitlisted": [],
        "voting": [],
        "order": [],
    }

    async def send_confirmation(tournament, *, to, username, token, expires_at):
        calls["confirmations"].append(
            {"to": to, "username": username, "token": token, "expires_at": expires_at}
        )
        calls["order"].append(("confirmation", to))

    async def send_completion(tournament, *, to, username, amount, pay_deadline):
        calls["completions"].append(
            {
                "to": to,
                "username": username,
                "amount": amount,
                "pay_deadline": pay_deadline,
            }
        )
        calls["order"].append(("completion", to))

    async def send_waitlisted(tournament, *, to, username):
        calls["waitlisted"].append({"to": to, "username": username})
        calls["order"].append(("waitlisted", to))

    async def send_voting(tournament, *, to, username):
        calls["voting"].append({"to": to, "username": username})
        calls["order"].append(("voting", to))

    monkeypatch.setattr(mail_module, "send_confirmation", send_confirmation)
    monkeypatch.setattr(mail_module, "send_completion", send_completion)
    monkeypatch.setattr(mail_module, "send_waitlisted", send_waitlisted)
    monkeypatch.setattr(mail_module, "send_voting", send_voting)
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
