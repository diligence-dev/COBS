from httpx import AsyncClient

from tests.casual_helpers import admin_headers
from tests.mail_helpers import make_mail_tournament


async def test_amount_prefill_defaults_and_saves_only_on_amount_question(
    client: AsyncClient,
):
    ah = await admin_headers(client)
    tid, _ = await make_mail_tournament(client, ah)

    detail = (await client.get(f"/tournaments/{tid}")).json()
    locked = {q["system_key"]: q for q in detail["signup_questions"][:2]}
    assert locked["amount"]["prefill"] == "25€"
    assert locked["email"]["prefill"] is None

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {**locked["amount"], "prefill": "  30 €  "},
                {
                    "kind": "text",
                    "text_de": "Frage",
                    "text_en": "Question",
                    "help_de": "",
                    "help_en": "",
                    "required": True,
                    "options": [],
                    "prefill": "darf nicht gespeichert werden",
                },
            ]
        },
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    questions = {q.get("system_key"): q for q in resp.json()}
    assert questions["amount"]["prefill"] == "30 €"
    assert questions["email"]["prefill"] is None
    assert questions[None]["prefill"] is None

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [{**questions["amount"], "prefill": ""}]},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text
    amount = next(q for q in resp.json() if q["system_key"] == "amount")
    assert amount["prefill"] is None
    # A later save of regular questions must not restore the cleared prefill.
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {
                    "kind": "text",
                    "text_de": "Neu",
                    "text_en": "New",
                    "help_de": "",
                    "help_en": "",
                    "required": True,
                    "options": [],
                }
            ]
        },
        headers=ah,
    )
    assert (
        next(q for q in resp.json() if q["system_key"] == "amount")["prefill"]
        is None
    )
