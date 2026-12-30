import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse

from cobs.config import check_secret_key, settings
from cobs.database import async_session
from cobs.logic import waitlist
from cobs.routes import areas, auth, batch_analysis, cube_pages, cubes, drafts, export, health, join_links, matches, optimizer_config, photos, rescue, simulate, simulate_draft, signup_confirmations, standings, team, test_data, timer, tournaments, users, votes, websocket

logger = logging.getLogger(__name__)

_LOCATION_PREFIXES = {"body", "query", "path", "header", "cookie"}


async def _sweep_loop() -> None:
    while True:
        try:
            async with async_session() as db:
                await waitlist.run_sweep(db)
        except Exception:
            logger.exception("Expired pending signup sweep failed")
        await asyncio.sleep(settings.confirm_sweep_seconds)


@asynccontextmanager
async def lifespan(app: FastAPI):
    check_secret_key(settings)
    task = asyncio.create_task(_sweep_loop())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task


def format_validation_errors(errors: list[dict]) -> str:
    """Turn Pydantic's error list into one readable line, e.g. "password: ..."."""
    parts = []
    for err in errors:
        msg = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
        loc = [str(x) for x in err.get("loc", ())]
        if loc and loc[0] in _LOCATION_PREFIXES:
            loc = loc[1:]
        parts.append(f"{'.'.join(loc)}: {msg}" if loc else msg)
    return "; ".join(parts)


async def _validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422, content={"detail": format_validation_errors(exc.errors())}
    )


def create_app() -> FastAPI:
    logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO))
    app = FastAPI(title="COBS", version="2.0.0", lifespan=lifespan)
    app.add_exception_handler(RequestValidationError, _validation_error_handler)

    @app.get("/", include_in_schema=False)
    async def dev_frontend():
        """In development the UI runs on another port; the API root leads there."""
        if settings.dev_frontend_url is None:
            raise HTTPException(status_code=404)
        return RedirectResponse(settings.dev_frontend_url)

    app.include_router(health.router, tags=["health"])
    app.include_router(auth.router)
    app.include_router(cube_pages.router)
    app.include_router(cubes.router)
    app.include_router(tournaments.router)
    app.include_router(team.router)
    app.include_router(areas.router)
    app.include_router(users.router)
    app.include_router(join_links.router)
    app.include_router(signup_confirmations.router)
    app.include_router(votes.router)
    app.include_router(drafts.router)
    app.include_router(optimizer_config.router)
    app.include_router(matches.router)
    app.include_router(rescue.router)
    app.include_router(standings.router)
    app.include_router(standings.pod_router)
    app.include_router(photos.router)
    app.include_router(timer.router)
    app.include_router(websocket.router)
    app.include_router(test_data.router)
    app.include_router(simulate.router)
    app.include_router(simulate_draft.router)
    app.include_router(export.router)
    app.include_router(batch_analysis.router)
    return app


app = create_app()
