import pytest

from cobs.config import settings

pytestmark = pytest.mark.asyncio


async def test_root_leads_to_the_dev_frontend(client, monkeypatch):
    monkeypatch.setattr(settings, "dev_frontend_url", "http://localhost:3001")

    resp = await client.get("/", follow_redirects=False)

    assert resp.status_code == 307
    assert resp.headers["location"] == "http://localhost:3001"


async def test_root_is_not_found_without_a_dev_frontend(client):
    resp = await client.get("/")

    assert resp.status_code == 404
