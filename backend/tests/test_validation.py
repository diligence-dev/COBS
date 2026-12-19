import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.jwt import hash_password
from cobs.models.tournament import TournamentPlayer
from cobs.models.user import User
from tests.conftest import NAMES, PW

pytestmark = pytest.mark.asyncio


def _h(resp) -> dict:
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


async def _add_legacy_user(db: AsyncSession, username: str, password: str) -> None:
    """Insert a user directly, bypassing the API rules (pre-existing account)."""
    db.add(User(username=username, password_hash=hash_password(password)))
    await db.commit()


async def _join_code(client: AsyncClient) -> str:
    admin = await client.post(
        "/auth/admin/setup", json={"username": "admin", "password": PW}
    )
    t = await client.post("/tournaments", json={"name": "T"}, headers=_h(admin))
    return t.json()["join_code"]


class TestAuthValidation:
    async def test_register_trims_username(self, client: AsyncClient):
        r = await client.post(
            "/auth/register", json={"username": "  Max  ", "password": PW, **NAMES}
        )
        assert r.status_code == 201
        me = await client.get("/auth/me", headers=_h(r))
        assert me.json()["username"] == "Max"

    async def test_register_trimmed_duplicate_is_conflict(self, client: AsyncClient):
        await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post("/auth/register", json={"username": "Max ", "password": PW, **NAMES})
        assert r.status_code == 409

    @pytest.mark.parametrize("name", ["", "   ", "x" * 51])
    async def test_register_rejects_bad_username(self, client: AsyncClient, name):
        r = await client.post("/auth/register", json={"username": name, "password": PW, **NAMES})
        assert r.status_code == 422
        assert isinstance(r.json()["detail"], str)

    @pytest.mark.parametrize("pw", ["", "1234567"])
    async def test_register_rejects_short_password(self, client: AsyncClient, pw):
        r = await client.post("/auth/register", json={"username": "Max", "password": pw, **NAMES})
        assert r.status_code == 422
        assert "password" in r.json()["detail"]

    async def test_register_errors_joined_into_one_string(self, client: AsyncClient):
        r = await client.post("/auth/register", json={"username": "", "password": "x", **NAMES})
        assert r.status_code == 422
        detail = r.json()["detail"]
        assert isinstance(detail, str)
        assert detail.startswith("username: ")
        assert "; password: " in detail

    async def test_admin_setup_rejects_short_password(self, client: AsyncClient):
        r = await client.post(
            "/auth/admin/setup", json={"username": "admin", "password": "short"}
        )
        assert r.status_code == 422
        assert "password" in r.json()["detail"]

    async def test_login_trims_username(self, client: AsyncClient):
        await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post("/auth/login", json={"username": " Max ", "password": PW})
        assert r.status_code == 200

    async def test_legacy_user_with_short_password_and_padded_name_can_login(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        r = await client.post("/auth/login", json={"username": "Max ", "password": "pw"})
        assert r.status_code == 200

    async def test_join_creates_user_with_trimmed_name(self, client: AsyncClient):
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "  Max ", "password": PW, **NAMES},
        )
        assert r.status_code == 200
        me = await client.get("/auth/me", headers=_h(r))
        assert me.json()["username"] == "Max"

    async def test_join_new_user_short_password_rejected(self, client: AsyncClient):
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Max", "password": "1234567"},
        )
        assert r.status_code == 422
        assert "password" in r.json()["detail"]

    async def test_join_new_user_blank_username_rejected(self, client: AsyncClient):
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "   ", "password": PW, **NAMES},
        )
        assert r.status_code == 422
        assert "username" in r.json()["detail"]

    async def test_join_existing_user_short_password_still_works(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Max ", "password": "pw"},
        )
        assert r.status_code == 200

    async def test_join_check_rejects_short_password_for_new_account(
        self, client: AsyncClient
    ):
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join-check",
            json={"join_code": code, "username": "Max", "password": "1234567"},
        )
        assert r.status_code == 422
        assert "password" in r.json()["detail"]

    async def test_join_check_accepts_existing_short_password(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join-check",
            json={"join_code": code, "username": "Max ", "password": "pw"},
        )
        assert r.status_code == 204, r.text

    async def test_join_check_rejects_wrong_password(self, client: AsyncClient):
        await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join-check",
            json={"join_code": code, "username": "Max", "password": "falsch-123"},
        )
        assert r.status_code == 401
        assert r.json()["detail"] == "Invalid password"

    async def test_join_check_creates_no_account(self, client: AsyncClient):
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join-check",
            json={"join_code": code, "username": "Max", "password": PW, **NAMES},
        )
        assert r.status_code == 204, r.text

        login = await client.post("/auth/login", json={"username": "Max", "password": PW})
        assert login.status_code == 401


class TestPaddedLegacyNames:
    async def test_register_rejected_when_padded_legacy_name_exists(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        r = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        assert r.status_code == 409

    async def test_admin_setup_rejected_when_padded_legacy_name_exists(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, " admin", "pw")
        r = await client.post(
            "/auth/admin/setup", json={"username": "admin", "password": PW}
        )
        assert r.status_code == 409

    async def test_legacy_padded_user_still_logs_in_after_collision_attempt(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post("/auth/login", json={"username": "Max ", "password": "pw"})
        assert r.status_code == 200

    async def test_join_cannot_create_duplicate_of_padded_legacy_name(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Max", "password": PW, **NAMES},
        )
        assert r.status_code == 401
        rows = await db_session.execute(
            select(User).where(func.trim(User.username) == "Max")
        )
        assert len(rows.scalars().all()) == 1

    async def test_join_cannot_create_duplicate_when_trimmed_name_is_ambiguous(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        await _add_legacy_user(db_session, " Max", "pw2")
        code = await _join_code(client)
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Max", "password": PW, **NAMES},
        )
        assert r.status_code == 401
        rows = await db_session.execute(
            select(User).where(func.trim(User.username) == "Max")
        )
        assert len(rows.scalars().all()) == 2

    async def test_exact_name_wins_when_both_exist(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "legacy-pw")
        await _add_legacy_user(db_session, "Max", "other-pw")
        ids = {
            u.username: str(u.id)
            for u in (await db_session.execute(select(User))).scalars().all()
        }

        r = await client.post("/auth/login", json={"username": "Max ", "password": "legacy-pw"})
        assert r.status_code == 200
        assert r.json()["user_id"] == ids["Max "]

        r = await client.post("/auth/login", json={"username": "Max", "password": "other-pw"})
        assert r.status_code == 200
        assert r.json()["user_id"] == ids["Max"]

    async def test_padded_legacy_name_logs_in_with_trimmed_name(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        r = await client.post("/auth/login", json={"username": "Max", "password": "pw"})
        assert r.status_code == 200

    async def test_padded_legacy_name_trimmed_login_wrong_password(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        await _add_legacy_user(db_session, "Max ", "pw")
        r = await client.post("/auth/login", json={"username": "Max", "password": "wrong"})
        assert r.status_code == 401


NEW_PW = "new-pw-12345"


async def _login(client: AsyncClient, password: str) -> int:
    r = await client.post("/auth/login", json={"username": "Max", "password": password})
    return r.status_code


class TestChangePassword:
    async def test_requires_current_password(self, client: AsyncClient):
        reg = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post(
            "/auth/change-password", json={"new_password": NEW_PW}, headers=_h(reg)
        )
        assert r.status_code == 400
        assert r.json()["detail"] == "Aktuelles Passwort ist falsch"
        assert await _login(client, PW) == 200

    async def test_wrong_current_password_rejected(self, client: AsyncClient):
        reg = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post(
            "/auth/change-password",
            json={"current_password": "wrong-pw-123", "new_password": NEW_PW},
            headers=_h(reg),
        )
        assert r.status_code == 400
        assert r.json()["detail"] == "Aktuelles Passwort ist falsch"
        assert await _login(client, PW) == 200
        assert await _login(client, NEW_PW) == 401

    async def test_changes_password(self, client: AsyncClient):
        reg = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post(
            "/auth/change-password",
            json={"current_password": PW, "new_password": NEW_PW},
            headers=_h(reg),
        )
        assert r.status_code == 200
        assert r.json() == {"ok": True}
        assert await _login(client, NEW_PW) == 200
        assert await _login(client, PW) == 401

    async def test_new_password_too_short(self, client: AsyncClient):
        reg = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        r = await client.post(
            "/auth/change-password",
            json={"current_password": PW, "new_password": "1234567"},
            headers=_h(reg),
        )
        assert r.status_code == 422
        assert "new_password" in r.json()["detail"]
        assert await _login(client, PW) == 200

    async def test_admin_impersonating_needs_no_current_password(
        self, client: AsyncClient
    ):
        admin = await client.post(
            "/auth/admin/setup", json={"username": "admin", "password": PW}
        )
        reg = await client.post("/auth/register", json={"username": "Max", "password": PW, **NAMES})
        imp = await client.post(
            "/auth/impersonate",
            json={"user_id": reg.json()["user_id"]},
            headers=_h(admin),
        )
        assert imp.status_code == 200
        r = await client.post(
            "/auth/change-password", json={"new_password": NEW_PW}, headers=_h(imp)
        )
        assert r.status_code == 200
        assert await _login(client, NEW_PW) == 200
        assert await _login(client, PW) == 401


async def _match_setup(client: AsyncClient) -> tuple[dict, str, str, dict, dict]:
    """Test tournament, one draft, round-1 pairings in the first pod.

    Returns (admin headers, tournament id, draft id, a non-bye match, player1 headers).
    """
    admin = await client.post(
        "/auth/admin/setup", json={"username": "admin", "password": PW}
    )
    ah = _h(admin)
    t = await client.post(
        "/test/tournament",
        json={"num_players": 4, "num_cubes": 2, "seed": 42},
        headers=ah,
    )
    tid = t.json()["tournament_id"]
    draft = await client.post(f"/tournaments/{tid}/drafts", headers=ah)
    did = draft.json()["id"]
    drafts = await client.get(f"/tournaments/{tid}/drafts", headers=ah)
    pod_id = drafts.json()[0]["pods"][0]["id"]
    pairings = await client.post(
        f"/tournaments/{tid}/drafts/{did}/pods/{pod_id}/pairings",
        json={"skip_photo_check": True},
        headers=ah,
    )
    match = next(m for m in pairings.json() if not m["is_bye"])
    login = await client.post(
        "/auth/login",
        json={"username": match["player1_username"], "password": "test"},
    )
    return ah, tid, did, match, _h(login)


async def _player_stats(db: AsyncSession, match: dict) -> list[tuple]:
    rows = await db.execute(
        select(
            TournamentPlayer.id,
            TournamentPlayer.match_points,
            TournamentPlayer.game_wins,
            TournamentPlayer.game_losses,
        )
        .where(
            TournamentPlayer.id.in_(
                [uuid.UUID(match["player1_id"]), uuid.UUID(match["player2_id"])]
            )
        )
        .order_by(TournamentPlayer.id)
    )
    return [tuple(r) for r in rows.all()]


class TestMatchScoreBounds:
    @pytest.mark.parametrize("p1,p2", [(-1, 0), (3, 0), (0, 50), (2, 2)])
    async def test_report_rejects_impossible_score(
        self, client: AsyncClient, db_session: AsyncSession, p1, p2
    ):
        _, tid, did, match, ph = await _match_setup(client)
        before = await _player_stats(db_session, match)
        r = await client.post(
            f"/tournaments/{tid}/drafts/{did}/matches/{match['id']}/report",
            json={"player1_wins": p1, "player2_wins": p2},
            headers=ph,
        )
        assert r.status_code == 422
        assert isinstance(r.json()["detail"], str)
        assert await _player_stats(db_session, match) == before
        listed = await client.get(f"/tournaments/{tid}/drafts/{did}/matches")
        stored = next(m for m in listed.json() if m["id"] == match["id"])
        assert stored["p1_reported_p1_wins"] is None
        assert stored["p1_reported_p2_wins"] is None

    @pytest.mark.parametrize("p1,p2", [(-1, 0), (3, 0), (2, 2)])
    async def test_resolve_rejects_impossible_score(self, client: AsyncClient, p1, p2):
        ah, tid, did, match, _ = await _match_setup(client)
        r = await client.post(
            f"/tournaments/{tid}/drafts/{did}/matches/{match['id']}/resolve",
            json={"player1_wins": p1, "player2_wins": p2},
            headers=ah,
        )
        assert r.status_code == 422
        assert isinstance(r.json()["detail"], str)

    async def test_two_two_message(self, client: AsyncClient):
        _, tid, did, match, ph = await _match_setup(client)
        r = await client.post(
            f"/tournaments/{tid}/drafts/{did}/matches/{match['id']}/report",
            json={"player1_wins": 2, "player2_wins": 2},
            headers=ph,
        )
        assert r.status_code == 422
        assert r.json()["detail"] == "Ergebnis 2-2 ist nicht möglich"

    @pytest.mark.parametrize("p1,p2", [(0, 0), (1, 1), (2, 1), (0, 2)])
    async def test_report_accepts_valid_score(self, client: AsyncClient, p1, p2):
        _, tid, did, match, ph = await _match_setup(client)
        r = await client.post(
            f"/tournaments/{tid}/drafts/{did}/matches/{match['id']}/report",
            json={"player1_wins": p1, "player2_wins": p2},
            headers=ph,
        )
        assert r.status_code == 200
        assert r.json()["p1_reported_p1_wins"] == p1
        assert r.json()["p1_reported_p2_wins"] == p2


async def _admin(client: AsyncClient) -> dict:
    admin = await client.post(
        "/auth/admin/setup", json={"username": "admin", "password": PW}
    )
    return _h(admin)


async def _tournament(client: AsyncClient, ah: dict) -> dict:
    r = await client.post("/tournaments", json={"name": "T"}, headers=ah)
    assert r.status_code == 201
    return r.json()


async def _cube(client: AsyncClient, ah: dict, name: str = "C") -> dict:
    r = await client.post("/cubes", json={"name": name}, headers=ah)
    assert r.status_code == 201
    return r.json()


async def _test_tournament_with_draft(client: AsyncClient) -> tuple[dict, str, dict]:
    """Test tournament (VOTING, 4 players, 2 cubes) with one draft. Returns (admin headers, tid, draft)."""
    ah = await _admin(client)
    t = await client.post(
        "/test/tournament",
        json={"num_players": 4, "num_cubes": 2, "seed": 42},
        headers=ah,
    )
    tid = t.json()["tournament_id"]
    draft = await client.post(f"/tournaments/{tid}/drafts", headers=ah)
    assert draft.status_code == 201
    return ah, tid, draft.json()


BAD_TOURNAMENT_NAMES = ["", "   ", "x" * 201]
GOOD_TOURNAMENT_NAMES = [("T", "T"), ("  T  ", "T"), ("x" * 200, "x" * 200)]
BAD_CUBE_NAMES = ["", "   ", "x" * 101]
GOOD_CUBE_NAMES = [("C", "C"), ("  C  ", "C"), ("x" * 100, "x" * 100)]


class TestBounds:
    # --- Tournament name ---

    @pytest.mark.parametrize("name", BAD_TOURNAMENT_NAMES)
    async def test_create_tournament_rejects_bad_name(self, client: AsyncClient, name):
        ah = await _admin(client)
        r = await client.post("/tournaments", json={"name": name}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith("name: ")

    @pytest.mark.parametrize("name,stored", GOOD_TOURNAMENT_NAMES)
    async def test_create_tournament_accepts_name(self, client: AsyncClient, name, stored):
        ah = await _admin(client)
        r = await client.post("/tournaments", json={"name": name}, headers=ah)
        assert r.status_code == 201
        assert r.json()["name"] == stored

    @pytest.mark.parametrize("name", BAD_TOURNAMENT_NAMES)
    async def test_update_tournament_rejects_bad_name(self, client: AsyncClient, name):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(f"/tournaments/{t['id']}", json={"name": name}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith("name: ")
        stored = await client.get(f"/tournaments/{t['id']}", headers=ah)
        assert stored.json()["name"] == "T"

    @pytest.mark.parametrize("name,stored", GOOD_TOURNAMENT_NAMES)
    async def test_update_tournament_accepts_name(self, client: AsyncClient, name, stored):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(f"/tournaments/{t['id']}", json={"name": name}, headers=ah)
        assert r.status_code == 200
        assert r.json()["name"] == stored

    # --- Tournament max_rounds ---

    @pytest.mark.parametrize("rounds", [-1, 0, 11])
    async def test_create_tournament_rejects_max_rounds(self, client: AsyncClient, rounds):
        ah = await _admin(client)
        r = await client.post(
            "/tournaments", json={"name": "T", "max_rounds": rounds}, headers=ah
        )
        assert r.status_code == 422
        assert r.json()["detail"].startswith("max_rounds: ")

    @pytest.mark.parametrize("rounds", [1, 10])
    async def test_create_tournament_accepts_max_rounds(self, client: AsyncClient, rounds):
        ah = await _admin(client)
        r = await client.post(
            "/tournaments", json={"name": "T", "max_rounds": rounds}, headers=ah
        )
        assert r.status_code == 201
        assert r.json()["max_rounds"] == rounds

    @pytest.mark.parametrize("rounds", [-1, 0, 11])
    async def test_update_tournament_rejects_max_rounds(self, client: AsyncClient, rounds):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(
            f"/tournaments/{t['id']}", json={"max_rounds": rounds}, headers=ah
        )
        assert r.status_code == 422
        assert r.json()["detail"].startswith("max_rounds: ")

    @pytest.mark.parametrize("rounds", [1, 10])
    async def test_update_tournament_accepts_max_rounds(self, client: AsyncClient, rounds):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(
            f"/tournaments/{t['id']}", json={"max_rounds": rounds}, headers=ah
        )
        assert r.status_code == 200
        assert r.json()["max_rounds"] == rounds

    @pytest.mark.parametrize("field", ["name", "max_rounds"])
    async def test_update_tournament_rejects_explicit_null(self, client: AsyncClient, field):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(f"/tournaments/{t['id']}", json={field: None}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith(f"{field}: ")
        stored = await client.get(f"/tournaments/{t['id']}", headers=ah)
        assert stored.json()["name"] == "T"
        assert stored.json()["max_rounds"] == 3

    async def test_patch_null_status_rejected(self, client: AsyncClient):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(f"/tournaments/{t['id']}", json={"status": None}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith("status: ")
        stored = await client.get(f"/tournaments/{t['id']}", headers=ah)
        assert stored.json()["status"] == t["status"]

    async def test_update_tournament_without_name_keeps_name(self, client: AsyncClient):
        ah = await _admin(client)
        t = await _tournament(client, ah)
        r = await client.patch(
            f"/tournaments/{t['id']}", json={"status": "DRAFTING"}, headers=ah
        )
        assert r.status_code == 200
        assert r.json()["name"] == "T"
        assert r.json()["max_rounds"] == 3

    async def test_max_rounds_cannot_drop_below_existing_drafts(self, client: AsyncClient):
        ah, tid, _ = await _test_tournament_with_draft(client)
        second = await client.post(
            f"/tournaments/{tid}/drafts", json={"skip_photo_check": True}, headers=ah
        )
        assert second.status_code == 201
        r = await client.patch(f"/tournaments/{tid}", json={"max_rounds": 1}, headers=ah)
        assert r.status_code == 400
        assert r.json()["detail"] == (
            "max_rounds darf nicht kleiner sein als die Zahl bereits erzeugter Drafts"
        )
        stored = await client.get(f"/tournaments/{tid}", headers=ah)
        assert stored.json()["max_rounds"] == 3

    async def test_max_rounds_may_equal_existing_drafts(self, client: AsyncClient):
        ah, tid, _ = await _test_tournament_with_draft(client)
        await client.post(
            f"/tournaments/{tid}/drafts", json={"skip_photo_check": True}, headers=ah
        )
        r = await client.patch(f"/tournaments/{tid}", json={"max_rounds": 2}, headers=ah)
        assert r.status_code == 200
        assert r.json()["max_rounds"] == 2

    # --- Cube name ---

    @pytest.mark.parametrize("name", BAD_CUBE_NAMES)
    async def test_create_cube_rejects_bad_name(self, client: AsyncClient, name):
        ah = await _admin(client)
        r = await client.post("/cubes", json={"name": name}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith("name: ")

    @pytest.mark.parametrize("name,stored", GOOD_CUBE_NAMES)
    async def test_create_cube_accepts_name(self, client: AsyncClient, name, stored):
        ah = await _admin(client)
        r = await client.post("/cubes", json={"name": name}, headers=ah)
        assert r.status_code == 201
        assert r.json()["name"] == stored

    @pytest.mark.parametrize("name", BAD_CUBE_NAMES)
    async def test_update_cube_rejects_bad_name(self, client: AsyncClient, name):
        ah = await _admin(client)
        cube = await _cube(client, ah)
        r = await client.patch(f"/cubes/{cube['id']}", json={"name": name}, headers=ah)
        assert r.status_code == 422
        assert r.json()["detail"].startswith("name: ")

    @pytest.mark.parametrize("name,stored", GOOD_CUBE_NAMES)
    async def test_update_cube_accepts_name(self, client: AsyncClient, name, stored):
        ah = await _admin(client)
        cube = await _cube(client, ah, "Old")
        r = await client.patch(f"/cubes/{cube['id']}", json={"name": name}, headers=ah)
        assert r.status_code == 200
        assert r.json()["name"] == stored

    # --- Cube max_players ---

    @pytest.mark.parametrize("players", [-1, 0])
    async def test_create_cube_rejects_max_players(self, client: AsyncClient, players):
        ah = await _admin(client)
        r = await client.post(
            "/cubes", json={"name": "C", "max_players": players}, headers=ah
        )
        assert r.status_code == 422
        assert r.json()["detail"].startswith("max_players: ")

    @pytest.mark.parametrize("players", [1, 8, None])
    async def test_create_cube_accepts_max_players(self, client: AsyncClient, players):
        ah = await _admin(client)
        r = await client.post(
            "/cubes", json={"name": "C", "max_players": players}, headers=ah
        )
        assert r.status_code == 201
        assert r.json()["max_players"] == players

    @pytest.mark.parametrize("players", [-1, 0])
    async def test_update_cube_rejects_max_players(self, client: AsyncClient, players):
        ah = await _admin(client)
        cube = await _cube(client, ah)
        r = await client.patch(
            f"/cubes/{cube['id']}", json={"max_players": players}, headers=ah
        )
        assert r.status_code == 422
        assert r.json()["detail"].startswith("max_players: ")

    @pytest.mark.parametrize("players", [1, 8])
    async def test_update_cube_accepts_max_players(self, client: AsyncClient, players):
        ah = await _admin(client)
        cube = await _cube(client, ah)
        r = await client.patch(
            f"/cubes/{cube['id']}", json={"max_players": players}, headers=ah
        )
        assert r.status_code == 200
        assert r.json()["max_players"] == players

    # --- Timer ---

    @pytest.mark.parametrize("minutes", [-1, 601])
    async def test_timer_rejects_minutes(self, client: AsyncClient, minutes):
        ah, tid, draft = await _test_tournament_with_draft(client)
        pod_id = draft["pods"][0]["id"]
        r = await client.post(
            f"/tournaments/{tid}/pods/{pod_id}/timer", json={"minutes": minutes}, headers=ah
        )
        assert r.status_code == 422
        assert r.json()["detail"].startswith("minutes: ")

    @pytest.mark.parametrize("minutes", [1, 600])
    async def test_timer_accepts_minutes(self, client: AsyncClient, minutes):
        ah, tid, draft = await _test_tournament_with_draft(client)
        pod_id = draft["pods"][0]["id"]
        r = await client.post(
            f"/tournaments/{tid}/pods/{pod_id}/timer", json={"minutes": minutes}, headers=ah
        )
        assert r.status_code == 200
        assert r.json()["timer_ends_at"] is not None

    @pytest.mark.parametrize("minutes", [0, None])
    async def test_timer_zero_or_none_clears(self, client: AsyncClient, minutes):
        ah, tid, draft = await _test_tournament_with_draft(client)
        pod_id = draft["pods"][0]["id"]
        url = f"/tournaments/{tid}/pods/{pod_id}/timer"
        await client.post(url, json={"minutes": 50}, headers=ah)
        r = await client.post(url, json={"minutes": minutes}, headers=ah)
        assert r.status_code == 200
        assert r.json()["timer_ends_at"] is None

    # --- Votes ---

    async def _vote_setup(self, client: AsyncClient) -> tuple[str, dict, list[str], str]:
        """Returns (tid, player headers, own tournament_cube ids, foreign tournament_cube id)."""
        ah = await _admin(client)
        t = await client.post(
            "/test/tournament",
            json={"num_players": 4, "num_cubes": 2, "seed": 42},
            headers=ah,
        )
        tid = t.json()["tournament_id"]
        detail = await client.get(f"/tournaments/{tid}", headers=ah)
        own = [c["id"] for c in detail.json()["cubes"]]
        username = detail.json()["players"][0]["username"]
        login = await client.post(
            "/auth/login", json={"username": username, "password": "test"}
        )

        other_cube = await _cube(client, ah, "Other")
        other = await client.post(
            "/tournaments",
            json={"name": "Other", "cube_ids": [other_cube["id"]]},
            headers=ah,
        )
        other_detail = await client.get(f"/tournaments/{other.json()['id']}", headers=ah)
        foreign = other_detail.json()["cubes"][0]["id"]
        return tid, _h(login), own, foreign

    @staticmethod
    def _votes(resp) -> dict:
        return {v["tournament_cube_id"]: v["vote"] for v in resp.json()}

    async def test_vote_for_foreign_cube_rejected_and_nothing_saved(self, client: AsyncClient):
        tid, ph, own, foreign = await self._vote_setup(client)
        before = self._votes(await client.get(f"/tournaments/{tid}/votes", headers=ph))
        new_vote = "AVOID" if before.get(own[0]) != "AVOID" else "DESIRED"
        r = await client.put(
            f"/tournaments/{tid}/votes",
            json={"votes": [
                {"tournament_cube_id": own[0], "vote": new_vote},
                {"tournament_cube_id": foreign, "vote": "DESIRED"},
            ]},
            headers=ph,
        )
        assert r.status_code == 400
        assert r.json()["detail"] == "Cube gehört nicht zu diesem Turnier"
        after = self._votes(await client.get(f"/tournaments/{tid}/votes", headers=ph))
        assert after == before

    async def test_vote_for_own_cubes_saved(self, client: AsyncClient):
        tid, ph, own, _ = await self._vote_setup(client)
        r = await client.put(
            f"/tournaments/{tid}/votes",
            json={"votes": [
                {"tournament_cube_id": own[0], "vote": "AVOID"},
                {"tournament_cube_id": own[1], "vote": "DESIRED"},
            ]},
            headers=ph,
        )
        assert r.status_code == 200
        after = self._votes(await client.get(f"/tournaments/{tid}/votes", headers=ph))
        assert after == {own[0]: "AVOID", own[1]: "DESIRED"}
