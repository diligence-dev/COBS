import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.models.tournament import Tournament
from cobs.models.user import User
from tests.casual_helpers import add_account_players, admin_headers, make_casual, make_cube
from tests.conftest import NAMES, PW

pytestmark = pytest.mark.asyncio

CLOSED = "Anmeldung ist geschlossen"
NAME_TAKEN = "Name ist in diesem Turnier schon vergeben"
NAME_IS_ACCOUNT = "Name gehört zu einem Account. Bitte mit Passwort beitreten."
GUEST_DENIED = "Gäste haben nur Zugriff auf ihr Turnier"


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _collect_broadcasts(monkeypatch) -> list[tuple[str, str, dict | None]]:
    """Replace the live-event broadcast with a collector."""
    from cobs.logic.ws_manager import manager

    events: list[tuple[str, str, dict | None]] = []

    async def fake_broadcast(tournament_id: str, event: str, data: dict | None = None):
        events.append((tournament_id, event, data))

    monkeypatch.setattr(manager, "broadcast", fake_broadcast)
    return events


async def _token(client: AsyncClient, ah: dict, tid: str) -> str:
    r = await client.get(f"/tournaments/{tid}/join-link", headers=ah)
    assert r.status_code == 200, r.text
    return r.json()["join_token"]


async def _casual(client: AsyncClient, cube_name: str = "Wednesday Cube"):
    ah = await admin_headers(client)
    tid = await make_casual(client, ah, await make_cube(client, ah, cube_name))
    return ah, tid, await _token(client, ah, tid)


async def _normal(client: AsyncClient, ah: dict, name: str = "Normal") -> tuple[str, str]:
    cube = await make_cube(client, ah, f"{name} Cube")
    r = await client.post(
        "/tournaments", json={"name": name, "cube_ids": [cube]}, headers=ah
    )
    assert r.status_code == 201, r.text
    return r.json()["id"], r.json()["join_code"]


async def _guest(client: AsyncClient, token: str, name: str) -> tuple[str, dict]:
    """Join a guest via the link; returns its TP id and auth headers."""
    r = await client.post(f"/join-links/{token}/guests", json={"username": name})
    assert r.status_code == 201, r.text
    headers = _bearer(r.json()["access_token"])
    me = (await client.get("/auth/me", headers=headers)).json()
    tid = me["guest_tournament_id"]
    players = (await client.get(f"/tournaments/{tid}")).json()["players"]
    [tp] = [p["id"] for p in players if p["user_id"] == me["id"]]
    return tp, headers


async def _register(client: AsyncClient, name: str) -> dict:
    r = await client.post("/auth/register", json={"username": name, "password": PW, **NAMES})
    assert r.status_code == 201, r.text
    return _bearer(r.json()["access_token"])


async def _close_by_draft(client: AsyncClient, ah: dict, tid: str) -> None:
    """Create a draft and put the status back to SETUP by hand."""
    r = await client.post(f"/tournaments/{tid}/drafts", headers=ah)
    assert r.status_code == 201, r.text
    r = await client.patch(f"/tournaments/{tid}", json={"status": "SETUP"}, headers=ah)
    assert r.status_code == 200, r.text


class TestJoinLinkInfo:
    async def test_info_lists_guests_only(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        anna_tp, _ = await _guest(client, token, "Anna")
        await add_account_players(client, tid, 1)

        r = await client.get(f"/join-links/{token}")
        assert r.status_code == 200, r.text
        assert r.json()["guests"] == [{"tournament_player_id": anna_tp, "username": "Anna"}]
        assert r.json()["registration_open"] is True and r.json()["is_casual"] is True
        assert r.json()["tournament_id"] == tid
        assert r.json()["tournament_name"] == "Mittwoch"
        assert r.json()["status"] == "SETUP"

    async def test_guests_sorted_by_name(self, client: AsyncClient):
        _, _, token = await _casual(client)
        for name in ("Zoe", "anna", "Max"):
            await _guest(client, token, name)
        r = await client.get(f"/join-links/{token}")
        assert [g["username"] for g in r.json()["guests"]] == ["anna", "Max", "Zoe"]

    async def test_info_exposes_capacity(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        _, tid, token = await _casual(client)
        r = await client.get(f"/join-links/{token}")
        assert r.json()["capacity"] is None

        tournament = await db_session.get(Tournament, uuid.UUID(tid))
        tournament.capacity = 16
        await db_session.commit()
        r = await client.get(f"/join-links/{token}")
        assert r.json()["capacity"] == 16

    async def test_unknown_token_404(self, client: AsyncClient):
        r = await client.get("/join-links/gibt-es-nicht")
        assert r.status_code == 404
        assert r.json()["detail"] == "Link ungültig"

    async def test_finished_is_410(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        await client.patch(f"/tournaments/{tid}", json={"status": "FINISHED"}, headers=ah)
        r = await client.get(f"/join-links/{token}")
        assert r.status_code == 410 and r.json()["detail"] == "Turnier ist beendet"
        r = await client.post(f"/join-links/{token}/guests", json={"username": "Anna"})
        assert r.status_code == 410 and r.json()["detail"] == "Turnier ist beendet"


class TestGuests:
    async def test_guest_joins_and_reports(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        r = await client.post(f"/join-links/{token}/guests", json={"username": "  Anna "})
        assert r.status_code == 201, r.text
        me = await client.get("/auth/me", headers=_bearer(r.json()["access_token"]))
        assert me.status_code == 200
        assert me.json()["is_sysadmin"] is False
        assert me.json()["username"] == "Anna" and me.json()["is_guest"] is True
        assert me.json()["guest_tournament_id"] == tid

    async def test_guest_row_has_tournament(
        self, client: AsyncClient, db_session: AsyncSession
    ):
        """Invariant: is_guest and guest_tournament_id are set together."""
        _, tid, token = await _casual(client)
        await _guest(client, token, "Anna")
        await add_account_players(client, tid, 1)
        users = (await db_session.execute(select(User))).scalars().all()
        for u in users:
            assert u.is_guest == (u.guest_tournament_id is not None), u.username
        [guest] = [u for u in users if u.is_guest]
        assert guest.guest_tournament_id == uuid.UUID(tid)

    async def test_guests_and_accounts_share_one_pod(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        await _guest(client, token, "Anna")
        await add_account_players(client, tid, 7)
        r = await client.post(f"/tournaments/{tid}/drafts", headers=ah)
        assert r.status_code == 201, r.text
        [pod] = r.json()["pods"]
        assert len(pod["players"]) == 8

    async def test_no_new_guest_after_draft(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        anna_tp, _ = await _guest(client, token, "Anna")
        for i in range(2, 9):
            await _guest(client, token, f"Gast {i}")
        await _close_by_draft(client, ah, tid)

        info = (await client.get(f"/join-links/{token}")).json()
        assert info["registration_open"] is False

        r = await client.post(f"/join-links/{token}/guests", json={"username": "Neu"})
        assert r.status_code == 400 and r.json()["detail"] == CLOSED

        r = await client.post(f"/join-links/{token}/guests/{anna_tp}/session")
        assert r.status_code == 200, r.text
        me = await client.get("/auth/me", headers=_bearer(r.json()["access_token"]))
        assert me.json()["username"] == "Anna"

    async def test_session_for_foreign_or_account_player_404(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        [account_tp] = await add_account_players(client, tid, 1)
        other = await make_casual(client, ah, await make_cube(client, ah, "Other"))
        foreign_tp, _ = await _guest(client, await _token(client, ah, other), "Tom")

        for tp in (account_tp, foreign_tp, str(uuid.uuid4())):
            r = await client.post(f"/join-links/{token}/guests/{tp}/session")
            assert r.status_code == 404, tp
            assert r.json()["detail"] == "Gast nicht gefunden"

    async def test_guests_only_in_casual(self, client: AsyncClient):
        ah = await admin_headers(client)
        tid, _ = await _normal(client, ah)
        token = await _token(client, ah, tid)
        r = await client.post(f"/join-links/{token}/guests", json={"username": "Anna"})
        assert r.status_code == 400
        assert r.json()["detail"] == "Gäste nur in Casual-Turnieren"
        info = (await client.get(f"/join-links/{token}")).json()
        assert info["is_casual"] is False and info["guests"] == []

    async def test_guest_name_collisions(self, client: AsyncClient):
        ah, _, token_a = await _casual(client)
        other = await make_casual(client, ah, await make_cube(client, ah, "Other"))
        token_b = await _token(client, ah, other)

        for token in (token_a, token_b):
            r = await client.post(f"/join-links/{token}/guests", json={"username": "Tom"})
            assert r.status_code == 201, r.text

        r = await client.post(f"/join-links/{token_a}/guests", json={"username": "tom "})
        assert r.status_code == 409 and r.json()["detail"] == NAME_TAKEN

        await _register(client, "Christoph")
        r = await client.post(f"/join-links/{token_a}/guests", json={"username": "Christoph"})
        assert r.status_code == 409 and r.json()["detail"] == NAME_IS_ACCOUNT

        info = (await client.get(f"/join-links/{token_a}")).json()
        assert [g["username"] for g in info["guests"]] == ["Tom"]

    async def test_guest_name_validated(self, client: AsyncClient):
        _, _, token = await _casual(client)
        r = await client.post(f"/join-links/{token}/guests", json={"username": "   "})
        assert r.status_code == 422
        assert r.json()["detail"].startswith("username: ")

    async def test_concurrent_same_guest_name(self, client: AsyncClient, monkeypatch):
        _, _, token = await _casual(client)
        r1 = await client.post(f"/join-links/{token}/guests", json={"username": "Tom"})
        assert r1.status_code == 201

        import cobs.logic.players as players

        async def never_taken(db, tournament_id, name):
            return False

        monkeypatch.setattr(players, "name_taken_in_tournament", never_taken)
        r2 = await client.post(f"/join-links/{token}/guests", json={"username": "Tom"})
        assert r2.status_code == 409 and r2.json()["detail"] == NAME_TAKEN
        assert len((await client.get(f"/join-links/{token}")).json()["guests"]) == 1


class TestRotation:
    async def test_rotation_invalidates_old_link(self, client: AsyncClient):
        ah, tid, old = await _casual(client)
        anna_tp, anna_headers = await _guest(client, old, "Anna")

        r = await client.post(f"/tournaments/{tid}/join-link/rotate", headers=ah)
        assert r.status_code == 200, r.text
        new = r.json()["join_token"]
        assert new != old and await _token(client, ah, tid) == new

        calls = [
            client.get(f"/join-links/{old}"),
            client.post(f"/join-links/{old}/guests", json={"username": "Neu"}),
            client.post(f"/join-links/{old}/guests/{anna_tp}/session"),
            client.post(
                f"/join-links/{old}/account", json={"username": "Konto", "password": PW, **NAMES}
            ),
        ]
        for call in calls:
            r = await call
            assert r.status_code == 404, r.request.url
            assert r.json()["detail"] == "Link ungültig"

        assert (await client.get(f"/join-links/{new}")).status_code == 200
        assert (await client.get("/auth/me", headers=anna_headers)).status_code == 200

    async def test_join_link_admin_routes(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        info = (await client.get(f"/join-links/{token}")).json()
        assert info["tournament_id"] == tid

        ph = await _register(client, "Spieler")
        assert (await client.get(f"/tournaments/{tid}/join-link", headers=ph)).status_code == 403
        r = await client.post(f"/tournaments/{tid}/join-link/rotate", headers=ph)
        assert r.status_code == 403
        assert await _token(client, ah, tid) == token

        r = await client.get(f"/tournaments/{uuid.uuid4()}/join-link", headers=ah)
        assert r.status_code == 404

    async def test_token_not_in_public_detail(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        detail = (await client.get(f"/tournaments/{tid}")).text
        assert token not in detail

    async def test_guest_token_blocked_on_link_routes(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        _, gh = await _guest(client, token, "Anna")
        responses = [
            await client.post(f"/join-links/{token}/me", headers=gh),
            await client.get(f"/tournaments/{tid}/join-link", headers=gh),
            await client.post(f"/tournaments/{tid}/join-link/rotate", headers=gh),
        ]
        assert all(r.status_code == 403 for r in responses)
        assert responses[0].json()["detail"] == GUEST_DENIED


class TestAccounts:
    async def test_account_joins_via_link(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        r = await client.post(
            f"/join-links/{token}/account", json={"username": " Neu ", "password": PW, **NAMES}
        )
        assert r.status_code == 200, r.text
        assert set(r.json()) == {
            "access_token",
            "token_type",
            "user_id",
            "tournament_id",
            "completion_mail_sent",
        }
        assert r.json()["tournament_id"] == tid
        assert r.json()["completion_mail_sent"] is False
        me = (await client.get("/auth/me", headers=_bearer(r.json()["access_token"]))).json()
        assert me["username"] == "Neu" and me["is_guest"] is False
        players = (await client.get(f"/tournaments/{tid}")).json()["players"]
        assert [p["username"] for p in players] == ["Neu"]

        login = await client.post("/auth/login", json={"username": "Neu", "password": PW})
        assert login.status_code == 200

        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Neu", "password": "falsch-123"}
        )
        assert r.status_code == 401 and r.json()["detail"] == "Invalid password"

    async def test_account_rules_like_join(self, client: AsyncClient):
        _, _, token = await _casual(client)
        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Neu", "password": "kurz"}
        )
        assert r.status_code == 422
        assert r.json()["detail"] == "password: mindestens 8 Zeichen"

    async def test_account_in_normal_tournament(self, client: AsyncClient):
        ah = await admin_headers(client)
        tid, _ = await _normal(client, ah)
        token = await _token(client, ah, tid)
        await _register(client, "Konto")
        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Konto", "password": PW, **NAMES}
        )
        assert r.status_code == 200, r.text
        players = (await client.get(f"/tournaments/{tid}")).json()["players"]
        assert [p["username"] for p in players] == ["Konto"]

    async def test_account_with_name_of_guest_in_same_tournament(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        await _guest(client, token, "Tom")
        await _register(client, "Tom")
        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Tom", "password": PW, **NAMES}
        )
        assert r.status_code == 409 and r.json()["detail"] == NAME_TAKEN
        players = (await client.get(f"/tournaments/{tid}")).json()["players"]
        assert len(players) == 1

    async def test_existing_player_account_after_close(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        await add_account_players(client, tid, 8)
        await _close_by_draft(client, ah, tid)

        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Spieler 1", "password": PW, **NAMES}
        )
        assert r.status_code == 200, r.text
        r = await client.post(
            f"/join-links/{token}/me", headers=_bearer(r.json()["access_token"])
        )
        assert r.status_code == 200 and r.json() == {
            "tournament_id": tid,
            "completion_mail_sent": False,
        }

        late = await _register(client, "Spät")
        r = await client.post(f"/join-links/{token}/me", headers=late)
        assert r.status_code == 400 and r.json()["detail"] == CLOSED
        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Spät", "password": PW, **NAMES}
        )
        assert r.status_code == 400 and r.json()["detail"] == CLOSED
        assert len((await client.get(f"/tournaments/{tid}")).json()["players"]) == 8

    async def test_me_joins_logged_in_account(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        ph = await _register(client, "Konto")
        for _ in range(2):
            r = await client.post(f"/join-links/{token}/me", headers=ph)
            assert r.status_code == 200, r.text
            assert r.json() == {
                "tournament_id": tid,
                "completion_mail_sent": False,
            }
        players = (await client.get(f"/tournaments/{tid}")).json()["players"]
        assert [p["username"] for p in players] == ["Konto"]
        mine = (await client.get("/tournaments/mine", headers=ph)).json()
        assert [t["id"] for t in mine] == [tid]

    async def test_no_orphan_account_on_rejected_join(self, client: AsyncClient):
        ah, tid, token = await _casual(client)
        await add_account_players(client, tid, 8)
        await _close_by_draft(client, ah, tid)
        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Neu", "password": PW, **NAMES}
        )
        assert r.status_code == 400 and r.json()["detail"] == CLOSED
        login = await client.post("/auth/login", json={"username": "Neu", "password": PW})
        assert login.status_code == 401

        _, _, token_b = await _casual(client, "Other")
        await _guest(client, token_b, "Tom")
        r = await client.post(
            f"/join-links/{token_b}/account", json={"username": "tom", "password": PW, **NAMES}
        )
        assert r.status_code == 409 and r.json()["detail"] == NAME_TAKEN
        login = await client.post("/auth/login", json={"username": "tom", "password": PW})
        assert login.status_code == 401


class TestJoinCodePaths:
    async def test_old_join_paths_unchanged(self, client: AsyncClient):
        ah = await admin_headers(client)
        tid, code = await _normal(client, ah)
        await add_account_players(client, tid, 8)
        r = await client.patch(f"/tournaments/{tid}", json={"status": "VOTING"}, headers=ah)
        assert r.status_code == 200
        r = await client.post(f"/tournaments/{tid}/drafts", headers=ah)
        assert r.status_code == 201, r.text

        r = await client.post(
            "/tournaments/join",
            json={"join_code": code.lower(), "username": "Nachzügler", "password": PW, **NAMES},
        )
        assert r.status_code == 200, r.text
        ph = await _register(client, "Konto")
        r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ph)
        assert r.status_code == 200, r.text
        assert r.json() == {
            "ok": True,
            "tournament_id": tid,
            "completion_mail_sent": False,
        }
        r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ph)
        assert r.status_code == 200
        assert len((await client.get(f"/tournaments/{tid}")).json()["players"]) == 10

    async def test_join_code_respects_casual_registration(self, client: AsyncClient):
        ah, tid, _ = await _casual(client)
        code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
        await add_account_players(client, tid, 8)
        await _close_by_draft(client, ah, tid)

        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Neu", "password": PW, **NAMES},
        )
        assert r.status_code == 400 and r.json()["detail"] == CLOSED
        login = await client.post("/auth/login", json={"username": "Neu", "password": PW})
        assert login.status_code == 401

        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Spieler 1", "password": PW, **NAMES},
        )
        assert r.status_code == 200, r.text

        ph = await _register(client, "Konto")
        r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ph)
        assert r.status_code == 400 and r.json()["detail"] == CLOSED
        login = await client.post("/auth/login", json={"username": "Spieler 2", "password": PW})
        sh = _bearer(login.json()["access_token"])
        r = await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=sh)
        assert r.status_code == 200, r.text

    async def test_join_code_name_of_guest_409(self, client: AsyncClient):
        _, tid, token = await _casual(client)
        await _guest(client, token, "Tom")
        code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Tom", "password": PW, **NAMES},
        )
        assert r.status_code == 409 and r.json()["detail"] == NAME_TAKEN
        login = await client.post("/auth/login", json={"username": "Tom", "password": PW})
        assert login.status_code == 401


class TestBroadcast:
    async def test_joins_broadcast_player_joined(self, client: AsyncClient, monkeypatch):
        ah, tid, token = await _casual(client)
        code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
        events = _collect_broadcasts(monkeypatch)

        def joined() -> list[dict | None]:
            return [d for t, e, d in events if e == "player_joined" and t == tid]

        async def tp_of(user_id: str) -> str:
            players = (await client.get(f"/tournaments/{tid}")).json()["players"]
            [tp] = [p["id"] for p in players if p["user_id"] == user_id]
            return tp

        r = await client.post(f"/join-links/{token}/guests", json={"username": "Anna"})
        assert r.status_code == 201
        anna_tp = await tp_of(r.json()["user_id"])
        assert joined() == [{"tournament_player_id": anna_tp}]

        r = await client.post(
            f"/join-links/{token}/account", json={"username": "Konto", "password": PW, **NAMES}
        )
        assert joined()[1:] == [{"tournament_player_id": await tp_of(r.json()["user_id"])}]

        ph = await _register(client, "Eingeloggt")
        me_id = (await client.get("/auth/me", headers=ph)).json()["id"]
        await client.post(f"/join-links/{token}/me", headers=ph)
        assert joined()[2:] == [{"tournament_player_id": await tp_of(me_id)}]

        r = await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Code", "password": PW, **NAMES},
        )
        assert joined()[3:] == [{"tournament_player_id": await tp_of(r.json()["user_id"])}]

        ch = await _register(client, "Code2")
        code2_id = (await client.get("/auth/me", headers=ch)).json()["id"]
        await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ch)
        assert joined()[4:] == [{"tournament_player_id": await tp_of(code2_id)}]

        # No event for re-joins and sessions.
        await client.post(f"/join-links/{token}/guests/{anna_tp}/session")
        await client.post(f"/join-links/{token}/me", headers=ph)
        await client.post(
            f"/join-links/{token}/account", json={"username": "Konto", "password": PW, **NAMES}
        )
        await client.post(
            "/tournaments/join",
            json={"join_code": code, "username": "Code", "password": PW, **NAMES},
        )
        await client.post("/tournaments/join-by-code", json={"join_code": code}, headers=ch)
        assert len(joined()) == 5
        assert len(events) == 5
