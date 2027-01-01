"""Round trip of the roles-and-areas and mail migrations on a real PostgreSQL.

Runs only when COBS_PG_MIGRATION_URL is set, e.g.
postgresql+asyncpg://drafttool:drafttool@localhost:55433/drafttool

WARNING: this test drops and recreates the schema "public" of that database.
Point it only at a throwaway database, never at one whose data you need.
"""
import asyncio
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from cobs.config import settings
from cobs.models.pending import PendingSignup
from cobs.models.tournament import Tournament
from cobs.models.user import User

PG_URL = os.environ.get("COBS_PG_MIGRATION_URL")
pytestmark = pytest.mark.skipif(not PG_URL, reason="COBS_PG_MIGRATION_URL not set")

PREV = "5d2f8b1e7a34"
BACKEND_DIR = Path(__file__).resolve().parent.parent


def _run(statements: list[tuple[str, dict]]) -> list[list]:
    async def go():
        engine = create_async_engine(PG_URL)
        try:
            out = []
            async with engine.begin() as conn:
                for sql, params in statements:
                    result = await conn.execute(sa.text(sql), params)
                    out.append(
                        [row[0] for row in result.all()] if result.returns_rows else []
                    )
            return out
        finally:
            await engine.dispose()

    return asyncio.run(go())


def q(sql: str) -> list:
    return _run([(sql, {})])[0]


def _seed_legacy_data() -> None:
    """Data as the schema at PREV knows it: three users, two of them admins,
    two tournaments with cube and player each, one draft, pod and match."""
    ids = {name: str(uuid.uuid4()) for name in (
        "admin", "alt2", "spieler", "t1", "t2", "c1", "c2", "tc1", "tc2",
        "tp1", "tp2", "d1", "p1", "m1",
    )}
    stmts = []
    for name, is_admin in (("admin", True), ("alt2", True), ("spieler", False)):
        stmts.append((
            "INSERT INTO users (id, username, password_hash, is_admin) "
            "VALUES (:id, :name, 'x', :is_admin)",
            {"id": ids[name], "name": name, "is_admin": is_admin},
        ))
    for n in ("1", "2"):
        stmts += [
            (
                "INSERT INTO tournaments (id, name, status, join_code, max_rounds, "
                "join_token) VALUES (:id, :name, 'SETUP', :code, 3, :token)",
                {"id": ids["t" + n], "name": "Turnier " + n, "code": "CODE000" + n,
                 "token": "token-" + n},
            ),
            (
                "INSERT INTO cubes (id, name, description) VALUES (:id, :name, '')",
                {"id": ids["c" + n], "name": "Cube " + n},
            ),
            (
                "INSERT INTO tournament_cubes (id, tournament_id, cube_id) "
                "VALUES (:id, :t, :c)",
                {"id": ids["tc" + n], "t": ids["t" + n], "c": ids["c" + n]},
            ),
            (
                "INSERT INTO tournament_players (id, tournament_id, user_id, "
                "match_points, game_wins, game_losses, dropped) "
                "VALUES (:id, :t, :u, 0, 0, 0, false)",
                {"id": ids["tp" + n], "t": ids["t" + n], "u": ids["spieler"]},
            ),
        ]
    stmts += [
        (
            "INSERT INTO drafts (id, tournament_id, round_number, status) "
            "VALUES (:id, :t, 1, 'ACTIVE')",
            {"id": ids["d1"], "t": ids["t1"]},
        ),
        (
            "INSERT INTO pods (id, draft_id, tournament_cube_id, pod_number, pod_size) "
            "VALUES (:id, :d, :tc, 1, 2)",
            {"id": ids["p1"], "d": ids["d1"], "tc": ids["tc1"]},
        ),
        (
            "INSERT INTO matches (id, pod_id, swiss_round, player1_id, player1_wins, "
            "player2_wins, is_bye, reported, has_conflict) "
            "VALUES (:id, :p, 1, :tp, 0, 0, true, false, false)",
            {"id": ids["m1"], "p": ids["p1"], "tp": ids["tp1"]},
        ),
    ]
    _run(stmts)


def test_roles_migration_roundtrip(monkeypatch):
    # alembic/env.py reads the URL from cobs.config.settings
    monkeypatch.setattr(settings, "database_url", PG_URL)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    _run([("DROP SCHEMA public CASCADE", {}), ("CREATE SCHEMA public", {})])
    command.upgrade(cfg, PREV)
    _seed_legacy_data()

    command.upgrade(cfg, "head")
    assert q("SELECT username FROM users WHERE is_sysadmin ORDER BY 1") == [
        "admin",
        "alt2",
    ]
    assert q("SELECT count(*) FROM tournaments WHERE area_id IS NULL") == [0]
    assert q("SELECT count(DISTINCT area_id) FROM tournaments") == [1]
    assert q("SELECT name FROM areas WHERE is_default") == ["Standard"]
    assert q("SELECT count(*) FROM tournament_team_members") == [4]

    command.downgrade(cfg, PREV)
    assert q("SELECT username FROM users WHERE is_admin ORDER BY 1") == [
        "admin",
        "alt2",
    ]
    assert q("SELECT count(*) FROM pg_type WHERE typname = 'arearoletype'") == [0]
    assert q("SELECT count(*) FROM matches") == [1]

    command.upgrade(cfg, "head")


def test_mail_migration_from_production_head(monkeypatch):
    """Upgrade f4b7d1c9a2e3 to head with existing data, then use the new schema
    through the ORM on PostgreSQL: JSON answers, UUIDs, timezone-aware timestamps,
    the pending-name unique constraint, and the mail columns."""
    monkeypatch.setattr(settings, "database_url", PG_URL)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    _run([("DROP SCHEMA public CASCADE", {}), ("CREATE SCHEMA public", {})])
    command.upgrade(cfg, "f4b7d1c9a2e3")

    ids = {name: str(uuid.uuid4()) for name in ("user", "tournament", "player")}
    area_id = q("SELECT id::text FROM areas WHERE is_default")[0]
    _run([
        (
            "INSERT INTO users (id, username, password_hash, is_sysadmin) "
            "VALUES (:id, 'existing', 'x', true)",
            {"id": ids["user"]},
        ),
        (
            "INSERT INTO tournaments (id, name, status, join_code, max_rounds, "
            "join_token, area_id) VALUES (:id, 'Existing', 'SETUP', "
            "'KEEP0001', 3, 'keep-token', :area)",
            {"id": ids["tournament"], "area": area_id},
        ),
        (
            "INSERT INTO tournament_players (id, tournament_id, user_id, "
            "match_points, game_wins, game_losses, dropped) "
            "VALUES (:id, :t, :u, 0, 0, 0, false)",
            {"id": ids["player"], "t": ids["tournament"], "u": ids["user"]},
        ),
    ])

    command.upgrade(cfg, "head")
    assert q("SELECT username FROM users ORDER BY 1") == ["existing"]
    assert q(
        "SELECT count(*) FROM users "
        "WHERE email IS NULL AND email_confirmed_at IS NULL"
    ) == [1]
    assert q("SELECT signup_flow_enabled FROM tournaments") == [False]
    assert q(
        "SELECT count(*) FROM tournaments WHERE completion_subject IS NULL "
        "AND completion_body IS NULL"
    ) == [1]
    assert q("SELECT confirm_expiry_hours FROM tournaments") == [48]
    assert q(
        "SELECT count(*) FROM tournaments WHERE mail_host IS NULL "
        "AND mail_port IS NULL AND mail_username IS NULL "
        "AND mail_password_enc IS NULL"
    ) == [1]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournaments' "
        "AND column_name IN ('signup_flow_enabled', 'completion_subject', "
        "'completion_body')"
    ) == [3]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND column_name = 'system_key'"
    ) == [1]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND column_name = 'prefill' AND is_nullable = 'YES' "
        "AND character_maximum_length = 200"
    ) == [1]
    assert q(
        "SELECT count(*) FROM information_schema.table_constraints "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND constraint_name = 'uq_signup_question_system_key'"
    ) == [1]
    assert q("SELECT count(*) FROM tournament_players") == [1]

    expires = datetime(2026, 12, 25, 17, 4, tzinfo=timezone.utc)
    answers = [{"question_id": str(uuid.uuid4()), "text": "Grüße"}]

    async def exercise_new_schema():
        engine = create_async_engine(PG_URL)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with Session() as session:
                pending = PendingSignup(
                    tournament_id=uuid.UUID(ids["tournament"]),
                    username="pending",
                    username_key="pending",
                    password_hash="x",
                    email="pending@example.com",
                    answers=answers,
                    expires_at=expires,
                )
                session.add(pending)
                await session.commit()

            async with Session() as session:
                loaded = await session.scalar(select(PendingSignup))
                assert loaded is not None
                assert loaded.id == pending.id
                assert loaded.tournament_id == uuid.UUID(ids["tournament"])
                assert loaded.answers == answers
                assert loaded.expires_at == expires

                session.add(PendingSignup(
                    tournament_id=uuid.UUID(ids["tournament"]),
                    username="pending2",
                    username_key="pending",
                    password_hash="x",
                    email="other@example.com",
                    answers=[],
                    expires_at=expires,
                ))
                with pytest.raises(IntegrityError):
                    await session.commit()
                await session.rollback()

            async with Session() as session:
                tournament = await session.get(
                    Tournament, uuid.UUID(ids["tournament"])
                )
                tournament.mail_host = "smtp.example.com"
                tournament.mail_port = 465
                tournament.mail_username = "username@example.com"
                tournament.mail_password_enc = "encrypted"
                tournament.signup_flow_enabled = True
                tournament.completion_subject = "{event} - Anmeldung vollständig"
                tournament.completion_body = "Hallo {name}"
                tournament.confirm_expiry_hours = 24
                user = await session.scalar(select(User))
                user.email = "existing@example.com"
                user.email_confirmed_at = expires
                await session.commit()

            async with Session() as session:
                tournament = await session.get(
                    Tournament, uuid.UUID(ids["tournament"])
                )
                assert tournament.mail_host == "smtp.example.com"
                assert tournament.mail_port == 465
                assert tournament.mail_username == "username@example.com"
                assert tournament.mail_password_enc == "encrypted"
                assert tournament.signup_flow_enabled is True
                assert tournament.completion_subject == "{event} - Anmeldung vollständig"
                assert tournament.completion_body == "Hallo {name}"
                assert tournament.confirm_expiry_hours == 24
                user = await session.scalar(select(User))
                assert user.email == "existing@example.com"
                assert user.email_confirmed_at == expires
        finally:
            await engine.dispose()

    asyncio.run(exercise_new_schema())

    command.downgrade(cfg, "c4d5e6f7a8b9")
    assert q("SELECT require_email FROM tournaments") == [False]
    assert q("SELECT payment_enabled FROM tournaments") == [False]
    assert q(
        "SELECT count(*) FROM tournaments WHERE payment_info_de IS NULL "
        "AND payment_info_en IS NULL"
    ) == [1]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournaments' "
        "AND column_name IN ('signup_flow_enabled', 'completion_subject', "
        "'completion_body')"
    ) == [0]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND column_name = 'system_key'"
    ) == [0]
    assert q(
        "SELECT count(*) FROM information_schema.table_constraints "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND constraint_name = 'uq_signup_question_system_key'"
    ) == [0]

    command.downgrade(cfg, "f4b7d1c9a2e3")
    assert q(
        "SELECT count(*) FROM information_schema.tables "
        "WHERE table_schema = 'public' AND table_name = 'pending_signups'"
    ) == [0]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'users' "
        "AND column_name IN ('email', 'email_confirmed_at')"
    ) == [0]
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournaments' "
        "AND column_name IN "
        "('require_email', 'confirm_expiry_hours', 'mail_host', "
        "'mail_port', 'mail_username', 'mail_password_enc', "
        "'signup_flow_enabled', 'completion_subject', 'completion_body')"
    ) == [0]
    assert q("SELECT count(*) FROM users") == [1]
    assert q("SELECT count(*) FROM tournaments") == [1]
    assert q("SELECT count(*) FROM tournament_players") == [1]

    command.upgrade(cfg, "head")
    assert q("SELECT username FROM users") == ["existing"]
    assert q("SELECT confirm_expiry_hours FROM tournaments") == [48]


def test_payment_deadline_hours_migration_converts_days(monkeypatch):
    monkeypatch.setattr(settings, "database_url", PG_URL)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    _run([("DROP SCHEMA public CASCADE", {}), ("CREATE SCHEMA public", {})])
    command.upgrade(cfg, "c4d5e6f7a8b9")

    area_id = q("SELECT id::text FROM areas WHERE is_default")[0]
    tournament_id = str(uuid.uuid4())
    _run([
        (
            "INSERT INTO tournaments (id, name, status, join_code, max_rounds, "
            "join_token, area_id, payment_deadline_days) VALUES (:id, 'Existing', "
            "'SETUP', 'HOURS001', 3, 'hours-token', :area, 7)",
            {"id": tournament_id, "area": area_id},
        ),
    ])

    command.upgrade(cfg, "head")
    assert q("SELECT payment_deadline_hours FROM tournaments") == [168]

    command.downgrade(cfg, "c4d5e6f7a8b9")
    assert q("SELECT payment_deadline_days FROM tournaments") == [7]


def test_amount_prefill_migration_backfills_existing_questions(monkeypatch):
    monkeypatch.setattr(settings, "database_url", PG_URL)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))

    _run([("DROP SCHEMA public CASCADE", {}), ("CREATE SCHEMA public", {})])
    command.upgrade(cfg, "d5e6f7a8b9c0")

    area_id = q("SELECT id::text FROM areas WHERE is_default")[0]
    ids = {name: str(uuid.uuid4()) for name in ("tournament", "amount", "other")}
    _run([
        (
            "INSERT INTO tournaments (id, name, status, join_code, max_rounds, "
            "join_token, area_id) VALUES (:id, 'Existing', 'SETUP', "
            "'PFILL001', 3, 'prefill-token', :area)",
            {"id": ids["tournament"], "area": area_id},
        ),
        (
            "INSERT INTO tournament_signup_questions (id, tournament_id, position, "
            "system_key, text_de, text_en) "
            "VALUES (:id, :t, 0, 'amount', 'Beitrag', 'Contribution')",
            {"id": ids["amount"], "t": ids["tournament"]},
        ),
        (
            "INSERT INTO tournament_signup_questions (id, tournament_id, position, "
            "text_de, text_en) VALUES (:id, :t, 1, 'Frage', 'Question')",
            {"id": ids["other"], "t": ids["tournament"]},
        ),
    ])

    command.upgrade(cfg, "head")
    assert q(
        "SELECT prefill FROM tournament_signup_questions "
        "WHERE system_key = 'amount'"
    ) == ["25€"]
    assert q(
        "SELECT prefill FROM tournament_signup_questions WHERE system_key IS NULL"
    ) == [None]

    command.downgrade(cfg, "d5e6f7a8b9c0")
    assert q(
        "SELECT count(*) FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'tournament_signup_questions' "
        "AND column_name = 'prefill'"
    ) == [0]
