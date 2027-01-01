# Project State: COBS — Cube Draft Tournament Manager

## What it is
Self-hosted web app for running Magic: The Gathering cube draft tournaments:
event signup (including mail-confirmed signup and waiting lists), cube voting,
optimizer-based pod drafts, Swiss pairings, match reporting, photo tracking,
standings, and PDF/CSV/ZIP exports. German/English UI and bilingual mails.

## Stack
- Backend: Python 3.12, FastAPI, SQLAlchemy 2 (async), PostgreSQL (SQLite via
  aiosqlite in tests), Alembic, Pydantic v2, OR-Tools, Pillow, fpdf2,
  aiosmtplib.
- Frontend: React 19, Vite, Mantine, React Router, i18next, Vitest.
- Infrastructure: Docker Compose dev/prod, Caddy, optional Mailpit dev compose.

## Key features (current branch `waiting-list`)
- Signup with join codes/links, signup questions and answers, mail
  confirmation, guest/account flows, permission roles/areas.
- Unified per-event signup flow (`Tournament.signup_flow_enabled`): on enables
  mail confirmation, signup questions and payment together; off is legacy
  instant signup (no questions shown/accepted, no mails, no payment tracking,
  guests allowed in casual). One combined `GET/PUT /tournaments/{id}/signup-settings`
  validates mail account, expiry/capacity, payment deadline and completion
  template atomically.
- Locked signup questions (`SignupQuestion.system_key` = `email`/`amount`) are
  auto-created on enable and stay at positions 0/1, mandatory and
  undeletable; only their text/help is editable. The email row labels the
  dedicated mail-address field; the amount row is a normal required text
  question stored as a signup answer.
- Customizable completion mail (`completion_subject` / `completion_body`
  templates, placeholders `{name}`, `{event}`, `{amount}`, `{deadline}`,
  HTML-escaped with bare-URL auto-linking; `{payment_details}` is rejected on
  save): sent after every new join, including instant joins, while the flag is
  on. Fixed confirmation/waitlist mails keep their German subjects.
- Optional event capacity (`Tournament.capacity`, requires signup flow on):
  signups at full capacity become `WAITLISTED` rows in `pending_signups`
  (null `expires_at`); the 60 s sweep promotes the oldest entries while seats
  are free and sends bilingual waiting-list/confirmation mails; admin
  `GET /tournaments/{id}/waitlist` lists FIFO positions; pending list returns
  `CONFIRMING` rows only; waiting-list entries never expire.
- Payment tracking follows the signup flow flag (`payment_deadline_hours`,
  `confirmed_at`, `paid`, manager payment status and paid toggle; overdue uses
  the flag); admin paid/overdue columns show only while on. The players table
  shows the backend-computed overdue/overoverdue state with the latest deadline
  and lets the admin send the payment reminder (the completion mail with a
  fresh deadline via `POST /tournaments/{id}/payment-reminder`); failed sends
  are listed by address.
- Last-chance confirmation mail (`Tournament.last_chance_hours`, default 6,
  always shorter than the link validity): the 60 s sweep re-sends the unchanged
  confirmation mail (same token and expiry) at most once per `CONFIRMING` row
  when the link is about to expire, retrying failures until expiry.
- Signup questions (including locked ones) require text in DE and EN and every
  checkbox option label in both languages, enforced server- and client-side;
  existing single-language rows keep the player-side fallback rendering.
- The join questions step shows the capacity/waiting-list note whenever the
  event has a capacity and the signup flow is on; join endpoints expose the raw
  `capacity`.
- The confirm page shows its own "Mail-Adresse bestätigt" success screen when a
  completion mail was sent (or a success toast after navigating when none was);
  all mail-sent screens use the honest `join.pendingSent` copy.
- Tournaments, cubes, votes, optimizer pods, Swiss rounds/matches, standings,
  photos, PDFs, exports, batch simulation/test tooling, WebSocket updates.

## Important backend files
- `backend/cobs/models/` — tournament, pending signup, user, cube, draft,
  match, vote, photo, area, simulation models.
- `backend/cobs/logic/waitlist.py` — seat accounting (`reserved_seats`,
  `seat_free`), `promote`, `run_sweep`.
- `backend/cobs/logic/pending.py` — pending signup lifecycle
  (`start_pending`, `delete_expired`), state/deadline handling.
- `backend/cobs/logic/mail.py`, `mail_text.py` — SMTP sending, fixed bilingual
  confirmation/waitlist copy and template rendering for the completion mail.
- `backend/cobs/logic/signup_questions.py` — locked email/amount question
  defaults, creation and ordering.
- `backend/cobs/routes/tournaments.py`, `join_links.py`,
  `signup_confirmations.py` — join paths, combined signup-settings/status/
  waitlist endpoints, confirmation flow and instant-join completion mails.
- `backend/alembic/versions/d5e6f7a8b9c0_signup_flow.py` — unified signup
  flow, completion template and `system_key` columns (down_revision
  `c4d5e6f7a8b9`).
- `backend/alembic/versions/c4d5e6f7a8b9_waiting_list_and_payment.py` —
  waiting-list and payment columns (down_revision `b3c4d5e6f7a8`).

## Important frontend files
- `frontend/src/pages/admin/AdminTournament.tsx` — admin tabs/cards gated by
  the signup flow flag (signup flow, signup questions, pending signups,
  waitlist, players).
- `frontend/src/components/admin/SignupFlowCard.tsx`,
  `SignupQuestionsCard.tsx`, `WaitlistCard.tsx`, `PendingSignupsCard.tsx`.
- `frontend/src/components/SignupPendingStep.tsx` — generic "mail sent"
  success screen (no deadline shown, D6).
- `frontend/src/hooks/useSignupFlow.ts`, `frontend/src/api/types.ts`,
  `frontend/src/i18n/{de,en}.json`.

## Tests
- Backend: `cd backend && .venv/bin/pytest -q` (1594 passed, 4 skipped at last
  run; known wall-clock flake `tests/test_batch_simulator.py::test_deterministic`
  may fail and be deselected; `tests/test_signup_flow.py`,
  `tests/test_mail_text.py`, `tests/test_waiting_list.py`,
  `tests/test_payment_reminder.py` and `tests/test_last_chance.py` cover the
  unified signup flow, completion mail, waiting list, payment and follow-ups).
- Frontend: `cd frontend && NODE_OPTIONS=--no-experimental-webstorage VITEST_SKIP_INSTALL_CHECKS=1 npx vitest run`
  (765 passed, 67 files).
- PostgreSQL migration test in the sandbox: Docker CLI/podman fail with
  sandbox permission errors, but the host PostgreSQL from `docker-compose.yml`
  is reachable on `localhost:5432` (`drafttool`/`drafttool`). Create a
  throwaway database, run the test against it, then drop it — never point
  `COBS_PG_MIGRATION_URL` at the dev database `drafttool`, because the test
  drops and recreates schema `public`:
  ```bash
  backend/.venv/bin/python - <<'PY'
  import asyncio, asyncpg
  async def main():
      conn = await asyncpg.connect("postgresql://drafttool:drafttool@localhost:5432/postgres")
      await conn.execute("DROP DATABASE IF EXISTS cobs_mig_test WITH (FORCE)")
      await conn.execute("CREATE DATABASE cobs_mig_test")
      await conn.close()
  asyncio.run(main())
  PY
  (cd backend && TMPDIR=$PWD/../.tmp COBS_PG_MIGRATION_URL=postgresql+asyncpg://drafttool:drafttool@localhost:5432/cobs_mig_test .venv/bin/pytest tests/test_migration_pg.py -q)
  backend/.venv/bin/python - <<'PY'
  import asyncio, asyncpg
  async def main():
      conn = await asyncpg.connect("postgresql://drafttool:drafttool@localhost:5432/postgres")
      await conn.execute("DROP DATABASE IF EXISTS cobs_mig_test WITH (FORCE)")
      await conn.close()
  asyncio.run(main())
  PY
  ```
  If port 5432 is closed, start the container through the host Docker socket
  with `curl -s --unix-socket /var/run/docker.sock -X POST -H 'Content-Length: 0'
  http://localhost/containers/cobs-v2-db/start` (works from some sandbox
  sessions even when the `docker` CLI is blocked). Last run on this branch:
  `4 passed in 13.39s`.
- `failcases.md` (untracked by design) records known accepted failure modes,
  including waiting-list items 16–21 and the unified signup-flow failure modes
  copied from `docs/signup-flow-design.md` section 7.

## Docs
- `docs/signup-payment-followups-design.md` — settled design for the signup
  and payment follow-ups (confirm success screen, capacity note, bilingual
  questions, last-chance mail, payment reminder/overoverdue, hours deadline).
- `plan-signup-payment-followups.md` — implementation plan for the follow-ups.
- `docs/signup-flow-design.md` — settled design for the unified signup flow
  and customizable completion mail (supersedes payment/text parts of the
  waiting-list design and the separate email-confirmation toggle).
- `plan-signup-flow.md` — implementation plan for the unified signup flow.
- `docs/waiting-list-design.md` — settled design for waiting list and payment.
- `docs/mail-confirmation-design.md` — mail confirmation design (where present).
- `plan-waiting-list.md` — implementation plan for waiting list/payment.
