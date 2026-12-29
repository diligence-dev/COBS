"""Matrix endpoint x role from the design (table "Endpoint × Rolle").

Each row sends one request per role of the world (tests/roles_world.py). A role in
`allowed` must get past the permission check (any status but 401/403; a domain
4xx for a random `X` id counts as passed). Every other role gets 403.
"""

import io
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute, iter_route_contexts
from httpx import AsyncClient
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

import cobs.auth.dependencies
import cobs.routes.cubes
from cobs.app import create_app
from cobs.auth.dependencies import (
    require_area_lead,
    require_cube_editor,
    require_organizer,
    require_sysadmin,
    require_staff,
    require_tournament_manager,
)
from cobs.schemas.optimizer import OptimizerSettings
from tests.conftest import PW
from tests.roles_world import ROLES, World, build_world

MANAGERS = frozenset({"sys", "lead_a", "to_team", "helper"})
ORGANIZERS = frozenset({"sys", "lead_a", "lead_b", "to_team", "to_a"})
STAFF = ORGANIZERS | {"helper"}
CUBE_EDITORS = ORGANIZERS | {"owner"}
SYS = frozenset({"sys"})
AREA_A_LEADS = frozenset({"sys", "lead_a"})


@dataclass(frozen=True)
class Row:
    key: str
    method: str
    template: str
    # path parameter -> World.ids key; "X" means a random id
    params: dict[str, str]
    allowed: frozenset[str]
    # JSON body; a string value "{KEY}" is replaced by World.ids[KEY]
    json: dict | None = None
    query: dict | None = None
    upload: bool = False


T = {"tournament_id": "T"}
TD = {"tournament_id": "T", "draft_id": "X"}
TDP = {"tournament_id": "T", "draft_id": "X", "pod_id": "X"}
TP = {"tournament_id": "T", "pod_id": "X"}
C = {"cube_id": "C"}
SCORE = {"player1_wins": 2, "player2_wins": 0}
OPTIMIZER = OptimizerSettings().model_dump()
BATCH = {"num_players": 8, "num_cubes": 1, "max_rounds": 1, "swiss_rounds_per_draft": 1,
         "num_simulations": 1}

MATRIX: list[Row] = [
    Row("r01", "PATCH", "/tournaments/{tournament_id}", T, MANAGERS, json={"name": "Neu"}),
    Row("r02", "POST", "/tournaments/{tournament_id}/cubes", T, MANAGERS, json={"cube_id": "{C}"}),
    Row("r03", "DELETE", "/tournaments/{tournament_id}/cubes/{cube_id}",
        {"tournament_id": "T", "cube_id": "C"}, MANAGERS),
    Row("r04", "GET", "/tournaments/{tournament_id}/votes/summary", T, MANAGERS),
    Row("r05", "POST", "/tournaments/{tournament_id}/drafts", T, MANAGERS, json={}),
    Row("r06", "GET", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/pdf", TD, MANAGERS),
    Row("r07", "POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pairings", TD, MANAGERS,
        json={}),
    Row("r08", "POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}/pairings",
        TDP, MANAGERS, json={}),
    Row("r09", "POST", "/tournaments/{tournament_id}/drafts/{draft_id}/matches/{match_id}/resolve",
        {"tournament_id": "T", "draft_id": "X", "match_id": "X"}, MANAGERS, json=SCORE),
    Row("r10", "GET", "/tournaments/{tournament_id}/drafts/{draft_id}/pairings/pdf", TD, MANAGERS),
    Row("r11", "GET", "/tournaments/{tournament_id}/drafts/{draft_id}/photos/status", TD, MANAGERS),
    Row("r12", "POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}/reset-round",
        TDP, MANAGERS, json={}),
    Row("r13", "POST", "/tournaments/{tournament_id}/drafts/{draft_id}/reset", TD, MANAGERS,
        json={}),
    Row("r14", "PATCH", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}", TDP,
        MANAGERS, json={"cube_id": "{C}"}),
    Row("r15", "POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer", TP, MANAGERS,
        json={"minutes": 50}),
    Row("r16", "POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/pause", TP, MANAGERS),
    Row("r17", "POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/resume", TP, MANAGERS),
    Row("r18", "POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/adjust", TP, MANAGERS,
        json={"minutes": 5}),
    Row("r19", "GET", "/tournaments/{tournament_id}/standings/pdf", T, MANAGERS),
    Row("r20", "GET", "/tournaments/{tournament_id}/drafts/{draft_id}/export", TD, MANAGERS),
    Row("r21", "GET", "/tournaments/{tournament_id}/export", T, MANAGERS),
    Row("r22", "POST", "/tournaments/{tournament_id}/simulate-draft", T, MANAGERS, json={}),
    Row("r23", "POST", "/tournaments/{tournament_id}/simulate-draft-multi", T, MANAGERS, json={}),
    Row("r24", "GET", "/tournaments/{tournament_id}/simulations", T, MANAGERS),
    Row("r25", "DELETE", "/tournaments/{tournament_id}/simulations/{simulation_id}",
        {"tournament_id": "T", "simulation_id": "X"}, MANAGERS),
    Row("r26", "GET", "/tournaments/{tournament_id}/join-link", T, MANAGERS),
    Row("r27", "POST", "/tournaments/{tournament_id}/join-link/rotate", T, MANAGERS),
    Row("r28", "GET", "/tournaments/{tournament_id}/optimizer-config", T, MANAGERS),
    Row("r29", "PUT", "/tournaments/{tournament_id}/optimizer-config", T, MANAGERS,
        json=OPTIMIZER),
    Row("r30", "DELETE", "/tournaments/{tournament_id}/optimizer-config", T, MANAGERS),
    Row("r31", "GET", "/tournaments/{tournament_id}/team", T, MANAGERS),
    Row("r32", "POST", "/tournaments/{tournament_id}/team", T, MANAGERS, json={"user_id": "{U}"}),
    Row("r33", "DELETE", "/tournaments/{tournament_id}/team/{user_id}",
        {"tournament_id": "T", "user_id": "helper"}, MANAGERS),
    Row("r34", "PATCH", "/tournaments/{tournament_id}/players/{tp_id}/drop",
        {"tournament_id": "T", "tp_id": "TP_P"}, MANAGERS | {"player"}),
    # The player drops someone else (the guest's seat): only managers and the guest.
    Row("r34b", "PATCH", "/tournaments/{tournament_id}/players/{tp_id}/drop",
        {"tournament_id": "T", "tp_id": "TP_G"}, MANAGERS | {"guest"}),
    Row("r35", "PATCH", "/tournaments/{tournament_id}", T, SYS, json={"area_id": "{B}"}),
    Row("r36", "POST", "/tournaments", {}, frozenset({"sys", "lead_a", "to_team", "to_a"}),
        json={"name": "Neu", "area_id": "{A}"}),
    Row("r37", "GET", "/tournaments", {}, STAFF),
    Row("r38", "GET", "/optimizer-config/defaults", {}, STAFF),
    Row("r39", "POST", "/cubes", {}, ORGANIZERS, json={"name": "Neu"}),
    Row("r40", "GET", "/cubes/cubecobra/{cubecobra_id}", {"cubecobra_id": "X"}, ORGANIZERS),
    Row("r41", "PATCH", "/cubes/{cube_id}", C, CUBE_EDITORS, json={"notes": "Neu"}),
    Row("r42", "PATCH", "/cubes/{cube_id}", C, ORGANIZERS, json={"owner_id": "{U}"}),
    Row("r43", "POST", "/cubes/{cube_id}/refresh", C, CUBE_EDITORS),
    Row("r44", "POST", "/cubes/{cube_id}/image", C, CUBE_EDITORS, upload=True),
    Row("r45", "DELETE", "/cubes/{cube_id}", C, SYS),
    Row("r46", "POST", "/auth/impersonate", {}, SYS, json={"user_id": "{U}"}),
    Row("r47", "POST", "/batch-analysis", {}, SYS, json=BATCH),
    Row("r48", "GET", "/batch-analysis", {}, SYS),
    Row("r49", "DELETE", "/batch-analysis/{analysis_id}", {"analysis_id": "X"}, SYS),
    Row("r50", "GET", "/batch-analysis/{analysis_id}/csv", {"analysis_id": "X"}, SYS),
    Row("r51", "POST", "/test/tournament", {}, SYS, json={"num_players": 2, "num_cubes": 1}),
    Row("r52", "POST", "/test/tournaments/{tournament_id}/simulate-results", T, SYS, json={}),
    Row("r53", "POST", "/test/tournaments/{tournament_id}/simulate-photos", T, SYS, json={}),
    Row("r54", "GET", "/areas", {}, STAFF),
    Row("r55", "POST", "/areas", {}, SYS, json={"name": "Neu"}),
    Row("r56", "PATCH", "/areas/{area_id}", {"area_id": "A"}, SYS, json={"name": "Neu"}),
    Row("r57", "DELETE", "/areas/{area_id}", {"area_id": "B"}, SYS),
    Row("r58", "GET", "/areas/{area_id}/members", {"area_id": "A"}, AREA_A_LEADS),
    Row("r59", "PUT", "/areas/{area_id}/members/{user_id}", {"area_id": "A", "user_id": "U"},
        AREA_A_LEADS, json={"role": "TO"}),
    Row("r60", "PUT", "/areas/{area_id}/members/{user_id}", {"area_id": "A", "user_id": "U"},
        SYS, json={"role": "LEAD"}),
    Row("r61", "DELETE", "/areas/{area_id}/members/{user_id}", {"area_id": "A", "user_id": "to_a"},
        AREA_A_LEADS),
    Row("r62", "DELETE", "/areas/{area_id}/members/{user_id}",
        {"area_id": "A", "user_id": "lead_a"}, SYS),
    Row("r63", "GET", "/sysadmins", {}, SYS),
    Row("r64", "PUT", "/users/{user_id}/sysadmin", {"user_id": "U"}, SYS, json={"is_sysadmin": True}),
    Row("r65", "GET", "/users", {}, STAFF, query={"q": "nu"}),
    Row("r66", "PUT", "/tournaments/{tournament_id}/signup-questions", T, MANAGERS,
        json={"questions": [{"kind": "text", "text_de": "Neu?", "text_en": "New?"}]}),
    Row("r67", "GET", "/tournaments/{tournament_id}/signup-answers", T, MANAGERS),
    Row("r68", "GET", "/tournaments/{tournament_id}/pending-signups", T, MANAGERS),
    Row("r69", "DELETE", "/tournaments/{tournament_id}/pending-signups/{pending_id}",
        {"tournament_id": "T", "pending_id": "X"}, MANAGERS),
    Row("r70", "GET", "/tournaments/{tournament_id}/mail-settings", T, MANAGERS),
    Row("r71", "PUT", "/tournaments/{tournament_id}/mail-settings", T, MANAGERS,
        json={"port": 465, "address": "username@example.com", "host": "smtp.example.com",
              "password": "app-pw"}),
    Row("r72", "GET", "/tournaments/{tournament_id}/payment-settings", T, MANAGERS),
    Row("r73", "PUT", "/tournaments/{tournament_id}/payment-settings", T, MANAGERS,
        json={"enabled": False, "deadline_days": 7, "info_de": "x", "info_en": "y"}),
    Row("r74", "GET", "/tournaments/{tournament_id}/payment-status", T, MANAGERS),
    Row("r75", "PATCH", "/tournaments/{tournament_id}/players/{tp_id}/paid",
        {"tournament_id": "T", "tp_id": "TP_P"}, MANAGERS, json={"paid": True}),
    Row("r76", "GET", "/tournaments/{tournament_id}/waitlist", T, MANAGERS),
]

# Dependencies that grant or deny access; a route using one must be in MATRIX.
GUARDS = {
    require_sysadmin,
    require_staff,
    require_organizer,
    require_tournament_manager,
    require_area_lead,
    require_cube_editor,
}
# Routes that check rights in the route body instead of a guard.
INLINE_CHECKED = {("PATCH", "/tournaments/{tournament_id}/players/{tp_id}/drop")}

# Every (method, template) that used require_admin before this package: rows 1-30
# and 36-53 of the design table (42 shares its template with 41, 35 with 1).
FORMER_ADMIN_ROUTES: frozenset[tuple[str, str]] = frozenset({
    ("PATCH", "/tournaments/{tournament_id}"),
    ("POST", "/tournaments/{tournament_id}/cubes"),
    ("DELETE", "/tournaments/{tournament_id}/cubes/{cube_id}"),
    ("GET", "/tournaments/{tournament_id}/votes/summary"),
    ("POST", "/tournaments/{tournament_id}/drafts"),
    ("GET", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/pdf"),
    ("POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pairings"),
    ("POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}/pairings"),
    ("POST", "/tournaments/{tournament_id}/drafts/{draft_id}/matches/{match_id}/resolve"),
    ("GET", "/tournaments/{tournament_id}/drafts/{draft_id}/pairings/pdf"),
    ("GET", "/tournaments/{tournament_id}/drafts/{draft_id}/photos/status"),
    ("POST", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}/reset-round"),
    ("POST", "/tournaments/{tournament_id}/drafts/{draft_id}/reset"),
    ("PATCH", "/tournaments/{tournament_id}/drafts/{draft_id}/pods/{pod_id}"),
    ("POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer"),
    ("POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/pause"),
    ("POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/resume"),
    ("POST", "/tournaments/{tournament_id}/pods/{pod_id}/timer/adjust"),
    ("GET", "/tournaments/{tournament_id}/standings/pdf"),
    ("GET", "/tournaments/{tournament_id}/drafts/{draft_id}/export"),
    ("GET", "/tournaments/{tournament_id}/export"),
    ("POST", "/tournaments/{tournament_id}/simulate-draft"),
    ("POST", "/tournaments/{tournament_id}/simulate-draft-multi"),
    ("GET", "/tournaments/{tournament_id}/simulations"),
    ("DELETE", "/tournaments/{tournament_id}/simulations/{simulation_id}"),
    ("GET", "/tournaments/{tournament_id}/join-link"),
    ("POST", "/tournaments/{tournament_id}/join-link/rotate"),
    ("GET", "/tournaments/{tournament_id}/optimizer-config"),
    ("PUT", "/tournaments/{tournament_id}/optimizer-config"),
    ("DELETE", "/tournaments/{tournament_id}/optimizer-config"),
    ("POST", "/tournaments"),
    ("GET", "/tournaments"),
    ("GET", "/optimizer-config/defaults"),
    ("POST", "/cubes"),
    ("GET", "/cubes/cubecobra/{cubecobra_id}"),
    ("PATCH", "/cubes/{cube_id}"),
    ("POST", "/cubes/{cube_id}/refresh"),
    ("POST", "/cubes/{cube_id}/image"),
    ("DELETE", "/cubes/{cube_id}"),
    ("POST", "/auth/impersonate"),
    ("POST", "/batch-analysis"),
    ("GET", "/batch-analysis"),
    ("DELETE", "/batch-analysis/{analysis_id}"),
    ("GET", "/batch-analysis/{analysis_id}/csv"),
    ("POST", "/test/tournament"),
    ("POST", "/test/tournaments/{tournament_id}/simulate-results"),
    ("POST", "/test/tournaments/{tournament_id}/simulate-photos"),
})

CUBECOBRA_META = {
    "name": "CubeCobra Cube",
    "image_url": None,
    "artist": None,
    "description": "https://cubecobra.com/cube/overview/x",
    "short_id": "x",
    "card_count": 360,
    "max_players": 8,
}


@pytest.fixture(autouse=True)
def no_cubecobra(monkeypatch):
    """Cube routes never reach the network in these tests."""

    async def fake_fetch(cubecobra_id: str) -> dict:
        return dict(CUBECOBRA_META)

    monkeypatch.setattr(cobs.routes.cubes, "fetch_cubecobra_metadata", fake_fetch)


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(buf, "PNG")
    return buf.getvalue()


def _fill(value, w: World):
    if isinstance(value, dict):
        return {k: _fill(v, w) for k, v in value.items()}
    if isinstance(value, str) and value.startswith("{") and value.endswith("}"):
        return w.ids[value[1:-1]]
    return value


def _url(row: Row, w: World) -> str:
    values = {
        name: str(uuid4()) if key == "X" else w.ids[key] for name, key in row.params.items()
    }
    return row.template.format(**values)


async def _send(client: AsyncClient, row: Row, w: World, role: str):
    kwargs: dict = {"headers": w.headers[role]}
    if row.json is not None:
        kwargs["json"] = _fill(row.json, w)
    if row.query is not None:
        kwargs["params"] = _fill(row.query, w)
    if row.upload:
        kwargs["files"] = {"file": ("x.png", _png(), "image/png")}
    return await client.request(row.method, _url(row, w), **kwargs)


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("row", MATRIX, ids=lambda r: r.key)
async def test_matrix(client: AsyncClient, db_session: AsyncSession, row: Row, role: str):
    w = await build_world(db_session)
    r = await _send(client, row, w, role)
    if role in row.allowed:
        assert r.status_code not in (401, 403), (r.status_code, r.text)
    else:
        assert r.status_code == 403, (r.status_code, r.text)


@pytest.mark.parametrize(
    ("key", "role", "detail"),
    [
        ("r01", "to_a", "Kein Zugriff auf dieses Turnier"),
        ("r37", "owner", "Kein Zugriff auf die Verwaltung"),
        ("r39", "helper", "Nur für TOs und Bereichsleitungen"),
        ("r41", "player", "Kein Recht, diesen Cube zu bearbeiten"),
        ("r45", "lead_a", "Nur für Sysadmins"),
        ("r34b", "player", "Not allowed"),
        ("r58", "lead_b", "Kein Zugriff auf diesen Bereich"),
        ("r60", "lead_a", "Nur Sysadmins ernennen Bereichsleitungen"),
        ("r62", "lead_a", "Nur Sysadmins ernennen Bereichsleitungen"),
        ("r65", "owner", "Kein Zugriff auf die Verwaltung"),
    ],
)
async def test_matrix_denial_detail(
    client: AsyncClient, db_session: AsyncSession, key: str, role: str, detail: str
):
    w = await build_world(db_session)
    row = next(r for r in MATRIX if r.key == key)
    r = await _send(client, row, w, role)
    assert (r.status_code, r.json()["detail"]) == (403, detail)


def _dependency_calls(dependant: Dependant) -> set:
    calls = set()
    for dep in dependant.dependencies:
        calls.add(dep.call)
        calls |= _dependency_calls(dep)
    return calls


def test_matrix_covers_every_guarded_route():
    # Finds routes whose dependency tree contains one of GUARDS. It does not see a
    # guard called from a helper function inside the route body, nor an inline check
    # in the route body that is not listed in INLINE_CHECKED: such routes must be
    # added to MATRIX by hand.
    # FastAPI wraps included routers; iter_route_contexts yields their routes with
    # the full path and the effective dependencies.
    app = create_app()
    guarded = {
        (m, r.path)
        for r in iter_route_contexts(app.routes)
        if isinstance(r.original_route, APIRoute)
        if _dependency_calls(r.dependant) & GUARDS
        for m in r.methods
    }
    assert guarded, "no guarded routes found"
    assert guarded | INLINE_CHECKED <= {(row.method, row.template) for row in MATRIX}


def test_require_admin_is_gone():
    assert not hasattr(cobs.auth.dependencies, "require_admin")
    route_files = list((Path(__file__).parents[1] / "cobs" / "routes").glob("*.py"))
    assert route_files
    assert not [p for p in route_files if "require_admin" in p.read_text()]


def test_former_admin_routes_all_open_to_sysadmin():
    assert len(FORMER_ADMIN_ROUTES) == 47
    rows = {(r.method, r.template): r for r in MATRIX}
    assert FORMER_ADMIN_ROUTES <= rows.keys()
    assert all("sys" in rows[k].allowed for k in FORMER_ADMIN_ROUTES)


async def test_former_admin_keeps_every_route(client: AsyncClient, db_session: AsyncSession):
    # The first admin, created the way the admin before the migration was.
    setup = await client.post("/auth/admin/setup", json={"username": "admin", "password": PW})
    assert setup.status_code == 201
    w = await build_world(db_session)
    w.headers["admin"] = {"Authorization": f"Bearer {setup.json()['access_token']}"}

    # One request per route, in MATRIX order: the requests share one world, and
    # the order keeps it consistent (r03 takes cube C out of T before r45 deletes C).
    rows: dict[tuple[str, str], Row] = {}
    for row in MATRIX:
        rows.setdefault((row.method, row.template), row)
    responses = {
        k: await _send(client, row, w, "admin")
        for k, row in rows.items()
        if k in FORMER_ADMIN_ROUTES
    }

    assert len(responses) == 47
    denied = {k: r.status_code for k, r in responses.items() if r.status_code in (401, 403)}
    assert not denied
    crashed = {k: r.text for k, r in responses.items() if r.status_code == 500}
    assert not crashed
