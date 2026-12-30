import uuid

from httpx import AsyncClient

from cobs.logic.signup_questions import all_questions, ensure_locked_questions
from cobs.models.area import Area
from cobs.models.tournament import SignupQuestion, Tournament
from tests.casual_helpers import admin_headers, make_cube


async def test_signup_flow_columns(db_session):
    t = Tournament.__table__.c
    q = SignupQuestion.__table__.c
    assert t.signup_flow_enabled.default.arg is False
    assert t.signup_flow_enabled.nullable is False
    assert t.completion_subject.nullable and t.completion_body.nullable
    for dropped in (
        "require_email",
        "payment_enabled",
        "payment_info_de",
        "payment_info_en",
    ):
        assert dropped not in t
    assert q.system_key.nullable
    assert any(
        c.name == "uq_signup_question_system_key"
        for c in SignupQuestion.__table__.constraints
    )


def _question(
    text_de: str = "Frage",
    text_en: str = "Question",
    *,
    kind: str = "text",
    required: bool = True,
    help_de: str = "",
    help_en: str = "",
    options: list[dict] | None = None,
) -> dict:
    return {
        "kind": kind,
        "text_de": text_de,
        "text_en": text_en,
        "help_de": help_de,
        "help_en": help_en,
        "required": required,
        "options": options or [],
    }


async def test_ensure_locked_questions_creates_defaults_and_orders_top(db_session):
    area = Area(name="Locked Area")
    db_session.add(area)
    await db_session.flush()
    tournament = Tournament(
        name="Locked Event",
        join_code=uuid.uuid4().hex[:8].upper(),
        area_id=area.id,
        signup_flow_enabled=True,
    )
    db_session.add(tournament)
    await db_session.flush()
    db_session.add_all(
        [
            SignupQuestion(
                tournament_id=tournament.id,
                position=0,
                text_de="Erste",
                text_en="First",
            ),
            SignupQuestion(
                tournament_id=tournament.id,
                position=1,
                text_de="Zweite",
                text_en="Second",
            ),
        ]
    )
    await db_session.flush()

    await ensure_locked_questions(db_session, tournament)
    qs = await all_questions(db_session, tournament.id)

    assert [(q.system_key, q.position, q.required, q.kind) for q in qs[:2]] == [
        ("email", 0, True, "email"),
        ("amount", 1, True, "text"),
    ]
    assert qs[0].text_de == "Mailadresse" and qs[0].text_en == "Mail address"
    assert qs[0].help_de == (
        "Darüber erreicht dich die Turnierleitung. "
        "Änderungen hier brauchen eine neue Bestätigung."
    )
    assert qs[0].help_en == (
        "The organizers reach you with this. Changing it needs a new confirmation."
    )
    assert qs[0].options == []
    assert qs[1].text_de == "Beitrag" and qs[1].text_en == "Contribution"
    assert qs[1].help_de == "" and qs[1].help_en == ""
    assert qs[1].options == []
    assert [q.position for q in qs] == [0, 1, 2, 3]
    assert [q.text_de for q in qs[2:]] == ["Erste", "Zweite"]


async def test_locked_questions_survive_save_and_stay_top(
    client: AsyncClient, db_session
):
    ah = await admin_headers(client)
    cube = await make_cube(client, ah, "Locked Cube")
    resp = await client.post(
        "/tournaments",
        json={"name": "Locked Event", "cube_ids": [cube]},
        headers=ah,
    )
    assert resp.status_code == 201, resp.text
    tid = resp.json()["id"]
    tournament = await db_session.get(Tournament, uuid.UUID(tid))
    tournament.signup_flow_enabled = True
    await ensure_locked_questions(db_session, tournament)
    await db_session.commit()

    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [_question("Frage", "Question")]},
        headers=ah,
    )
    assert resp.status_code == 200, resp.text

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    questions = detail.json()["signup_questions"]
    assert [
        (q["system_key"], q["text_de"], q["kind"], q["required"])
        for q in questions
    ] == [
        ("email", "Mailadresse", "email", True),
        ("amount", "Beitrag", "text", True),
        (None, "Frage", "text", True),
    ]

    email, amount, regular = questions
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={
            "questions": [
                {**_question("Frage", "Question"), "id": regular["id"]},
                {
                    **_question(
                        "Neue Mail",
                        "New mail",
                        kind="checkboxes",
                        required=False,
                        help_de="Hilfe",
                        help_en="Help",
                        options=[{"de": "Ja", "en": "Yes"}],
                    ),
                    "id": email["id"],
                },
            ]
        },
        headers=ah,
    )
    assert resp.status_code == 200, resp.text

    detail = await client.get(f"/tournaments/{tid}")
    assert detail.status_code == 200, detail.text
    questions = detail.json()["signup_questions"]
    assert [
        (
            q["id"],
            q["system_key"],
            q["text_de"],
            q["text_en"],
            q["help_de"],
            q["help_en"],
            q["kind"],
            q["required"],
            q["options"],
        )
        for q in questions
    ] == [
        (
            email["id"],
            "email",
            "Neue Mail",
            "New mail",
            "Hilfe",
            "Help",
            "email",
            True,
            [],
        ),
        (
            amount["id"],
            "amount",
            "Beitrag",
            "Contribution",
            "",
            "",
            "text",
            True,
            [],
        ),
        (
            regular["id"],
            None,
            "Frage",
            "Question",
            "",
            "",
            "text",
            True,
            [],
        ),
    ]

    blank = {**_question(" ", "", kind="text"), "id": email["id"]}
    resp = await client.put(
        f"/tournaments/{tid}/signup-questions",
        json={"questions": [blank]},
        headers=ah,
    )
    assert resp.status_code == 422
    detail = await client.get(f"/tournaments/{tid}")
    assert detail.json()["signup_questions"][0]["text_de"] == "Neue Mail"
