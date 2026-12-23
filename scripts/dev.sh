#!/usr/bin/env bash
# The dev servers on their own ports, so they can run next to the containers.
# Started by `make dev`, which puts this script into the nono sandbox.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
api_port=${API_PORT:-8001}
web_port=${WEB_PORT:-3001}
host=${DEV_HOST:-127.0.0.1}

mkdir -p "$root/.tmp"
export TMPDIR="$root/.tmp"

# The snap docker CLI cannot run inside nono; the daemon socket can. Start the
# database container only when nothing answers on 5432.
if ! (exec 3<>"/dev/tcp/127.0.0.1/5432") 2>/dev/null; then
  echo "starting the database container..."
  curl -fsS -X POST --unix-socket /var/run/docker.sock -H 'Content-Length: 0' \
    http://localhost/containers/cobs-v2-db/start >/dev/null
fi

cd "$root/backend"

# Opening the port is not enough: Postgres still refuses queries while starting.
db_ready() {
  .venv/bin/python - <<'PY' >/dev/null 2>&1
import asyncio
import asyncpg
from cobs.config import settings

async def check():
    conn = await asyncpg.connect(
        settings.database_url.replace("postgresql+asyncpg://", "postgresql://")
    )
    await conn.close()

asyncio.run(check())
PY
}
for _ in $(seq 1 30); do
  db_ready && break
  sleep 1
done

.venv/bin/alembic upgrade head
COBS_DEV_FRONTEND_URL="http://localhost:$web_port" \
COBS_PUBLIC_BASE_URL="http://localhost:$web_port" \
  .venv/bin/uvicorn cobs.app:app --host "$host" --port "$api_port" &
api_pid=$!

cd "$root/frontend"
API_URL="http://localhost:$api_port" NODE_OPTIONS=--no-experimental-webstorage \
  ./node_modules/.bin/vite --host "$host" --port "$web_port" --strictPort &
web_pid=$!

cleanup() {
  kill "$api_pid" "$web_pid" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "app:      http://localhost:$web_port"
echo "backend:  http://localhost:$api_port (redirects to the app)"
echo "press Ctrl-C to stop both"

wait "$web_pid"
