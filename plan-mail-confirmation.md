# Mail Confirmation for Signups — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Events that require an email address stage the signup, mail a confirmation link, and only create the account, player, answers and votes when the link is clicked.

**Architecture:** A new `pending_signups` staging table holds the unconfirmed submission; four join endpoints branch to it and answer `202` instead of issuing a token; one confirm endpoint replays the existing creation path (`add_player_to_tournament`) and mails a completion notice; a 60 s lifespan coroutine deletes expired rows; each event stores its own SMTP account with the password encrypted at rest.

**Tech Stack:** FastAPI, SQLAlchemy 2 (async, PostgreSQL + aiosqlite in tests), Alembic, Pydantic v2, `aiosmtplib`, `cryptography` (already an indirect dependency via `python-jose`), React 19 + Mantine + i18next + Vitest.

**Spec:** `docs/mail-confirmation-design.md` — read it first; this plan implements it and never contradicts it.

## Global Constraints

- Happy path only. Do not build error recovery that the spec does not name; anything else goes into `failcases.md` (the file is not git-tracked).
- TDD: every task starts with the failing test. No implementation step precedes its red run.
- Alembic: exactly one new revision, `down_revision = "f4b7d1c9a2e3"`. Keep `alembic heads` at one head.
- Python 3.12, no new type-suppression comments, imports at module top, German detail strings as written in the spec.
- Copy: exactly the strings in the spec, section 6. In new copy always "Mail", never "E-Mail"; the organizer is "die Turnierleitung". Screens use i18n keys in `frontend/src/i18n/de.json` and `en.json`; mails are bilingual in one message with the `- - - English - - -` separator.
- Deadlines: store UTC, render `dd.MM.yyyy, HH:mm` in `Europe/Berlin` in both languages.
- The mail password is write-only: no response may contain it, and it must never be logged.
- Guests, confirmed accounts and events without `require_email` behave exactly as before; no existing test may need to change for them.
- Frontend: no `any`, no `!` non-null assertions, follow the existing Mantine/i18n patterns in the touched files.
- No worktree, no branch switching, no merge: commit on the current branch.

## Review Focus

The five uncovered failure modes most likely to bite, each pinned by a test named below.

1. **Naive vs aware datetimes.** SQLite returns `expires_at` without tzinfo while PostgreSQL returns aware values; a mixed comparison raises or silently misjudges expiry. Pinned by `test_expired_row_is_410_with_naive_datetime` (Task 9).
2. **A join path that forgets the 202 branch.** Any unpatched path returns a session to an unconfirmed player, the one state the feature exists to prevent. Pinned by `test_all_four_join_paths_stage` (Task 8).
3. **The replace path's password check.** A wrong password must answer 409 and must not send a mail or move `expires_at`. Pinned by `test_replace_with_wrong_password_does_not_mail` (Task 7).
4. **Token tampering.** Changing the id or the address half must answer 404 and must never touch another row. Pinned by `test_token_roundtrip` (Task 3) and `test_tampered_token_is_404` / `test_token_of_other_row_is_404` (Task 9).
5. **A failed send leaving a row.** Q4b: SMTP failure must leave nothing behind. Pinned by `test_failed_send_leaves_no_row` (Task 7).

## Test Fixtures

Task 7 creates `backend/tests/mail_helpers.py`; every later backend test uses it, so no test invents its own setup:

```python
async def make_mail_tournament(client, ah, *, hours: int = 48) -> tuple[str, str]:
    """Create an event with mail settings, require_email on, two questions.
    Returns (tournament_id, join_token)."""


def fake_mail(monkeypatch) -> dict[str, list]:
    """Replace cobs.logic.mail.send_confirmation and send_completion.
    Returns {"confirmations": [{"to", "username", "token"}], "completions": [...]}"""


async def staged(client, tid: str, token: str, *, username: str = "Anna",
                 password: str = PW, email: str = "anna@example.com") -> dict:
    """POST /join-links/{token}/account for a mail-enforced event; returns the body."""
```

---

### Task 1: Settings and the encryption helper

**Files:**
- Modify: `backend/cobs/config.py`
- Create: `backend/cobs/logic/secrets.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `settings.secret_key: str`, `settings.public_base_url: str`, `settings.confirm_sweep_seconds: int`; `encrypt_secret(plain: str) -> str`; `decrypt_secret(value: str) -> str` (raises `ValueError` on tampering).

- [ ] **Step 1: Write the failing test**

```python
from cobs.logic.secrets import decrypt_secret, encrypt_secret


def test_secret_roundtrip_is_not_plaintext(monkeypatch):
    from cobs.config import settings

    monkeypatch.setattr(settings, "secret_key", "test-key")
    secret = "app-password-123"
    value = encrypt_secret(secret)
    assert secret not in value
    assert decrypt_secret(value) == secret
    assert encrypt_secret(secret) != value  # fresh nonce each time


def test_tampered_secret_raises(monkeypatch):
    from cobs.config import settings

    monkeypatch.setattr(settings, "secret_key", "test-key")
    value = encrypt_secret("x")
    with pytest.raises(ValueError):
        decrypt_secret(value[:-4] + "AAAA")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k secret`
Expected: FAIL, `ModuleNotFoundError: cobs.logic.secrets`

- [ ] **Step 3: Implement**

Add to `Settings` (with a comment that rotating `secret_key` invalidates pending links and stored mail passwords):

```python
    secret_key: str = "change-me-secret-key"
    public_base_url: str = "http://localhost:3000"
    confirm_sweep_seconds: int = 60
```

`backend/cobs/logic/secrets.py`: AES-GCM with `key = hashlib.sha256(settings.secret_key.encode()).digest()`, value `base64.urlsafe_b64encode(nonce + ciphertext).decode()`, `nonce = os.urandom(12)`. Decode failures and MAC errors become `ValueError`. Read `settings.secret_key` at call time, not at import time.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k secret`
Expected: PASS (2 passed)

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/config.py backend/cobs/logic/secrets.py backend/tests/test_mail_confirmation.py
git commit -m "add secret key setting and password encryption helper"
```

---

### Task 2: Models and migration

**Files:**
- Modify: `backend/cobs/models/user.py`, `backend/cobs/models/tournament.py`
- Create: `backend/cobs/models/pending.py`
- Modify: `backend/cobs/models/__init__.py`
- Create: `backend/alembic/versions/b3c4d5e6f7a8_mail_confirmation.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `PendingSignup` with fields `id, tournament_id, user_id, username, username_key, password_hash, first_name, last_name, email, answers, expires_at, created_at, updated_at`; `User.email`, `User.email_confirmed_at`; `Tournament.require_email`, `Tournament.confirm_expiry_hours`, `Tournament.mail_host`, `Tournament.mail_port`, `Tournament.mail_username`, `Tournament.mail_password_enc`; `Tournament.mail_configured` property.

- [ ] **Step 1: Write the failing test**

```python
async def test_pending_signup_columns(db_session):
    from cobs.models.pending import PendingSignup

    tid, uid = uuid.uuid4(), uuid.uuid4()
    row = PendingSignup(
        tournament_id=tid, user_id=uid, username="Anna", username_key="anna",
        password_hash="x", email="anna@example.com", answers=[],
        expires_at=datetime.now(timezone.utc),
    )
    db_session.add(row)
    await db_session.flush()
    assert row.id is not None and row.created_at is not None


async def test_tournament_mail_column_defaults():
    from cobs.models.tournament import Tournament

    t = Tournament.__table__.c
    assert t.require_email.default.arg is False
    assert t.confirm_expiry_hours.default.arg == 48
    assert Tournament(name="X", join_code="ABCD1234").mail_configured is False
    assert Tournament(name="X", join_code="ABCD1234", mail_host="smtp.example.com").mail_configured
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "pending_signup_columns or mail_column_defaults"`
Expected: FAIL, `ModuleNotFoundError: cobs.models.pending`

- [ ] **Step 3: Implement**

Copy the column list and types from the spec, section 3. `answers` is `JSON` holding `[{"question_id": str, "text": str}]`. Add `UniqueConstraint("tournament_id", "username_key", name="uq_pending_tournament_username")` and an index on `tournament_id`. Register the model in `cobs/models/__init__.py` so `Base.metadata.create_all` in tests sees it. `Tournament.mail_configured` returns `self.mail_host is not None`.

Migration `b3c4d5e6f7a8`: add the two `users` columns, the six `tournaments` columns (with `server_default=sa.false()` / `"48"`), create `pending_signups` with its FK cascades, unique constraint and index; mirror it in `downgrade()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "pending_signup_columns or mail_column_defaults" && .venv/bin/alembic heads`
Expected: PASS, and one head line containing `b3c4d5e6f7a8 (head)`

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/models backend/alembic/versions/b3c4d5e6f7a8_mail_confirmation.py backend/tests/test_mail_confirmation.py
git commit -m "add pending signup model and mail settings columns"
```

---

### Task 3: Link token and email normalization

**Files:**
- Create: `backend/cobs/logic/signup_links.py`
- Test: `backend/tests/test_signup_links.py`

**Interfaces:**
- Produces: `normalize_email(value: str) -> str`; `signup_token(pending_id: uuid.UUID, email: str) -> str`; `pending_id_from_token(token: str) -> uuid.UUID | None`; `token_matches(token: str, pending: PendingSignup) -> bool`; `is_expired(expires_at: datetime) -> bool`.

- [ ] **Step 1: Write the failing test**

```python
def test_same_address_same_token():
    pid = uuid.uuid4()
    assert signup_token(pid, "a@example.com") == signup_token(pid, "a@example.com")


def test_changed_address_new_token():
    pid = uuid.uuid4()
    assert signup_token(pid, "a@example.com") != signup_token(pid, "b@example.com")


def test_token_roundtrip():
    pid = uuid.uuid4()
    token = signup_token(pid, "a@example.com")
    assert pending_id_from_token(token) == pid
    assert pending_id_from_token("nonsense") is None
    assert pending_id_from_token(f"{pid}.AAAA") == pid  # id parses, MAC decides


def test_normalize_email():
    assert normalize_email("  Anna@Example.COM ") == "anna@example.com"


def test_is_expired_handles_naive_and_aware():
    past = datetime.now(timezone.utc) - timedelta(minutes=1)
    future = datetime.now(timezone.utc) + timedelta(minutes=1)
    assert is_expired(past) and is_expired(past.replace(tzinfo=None))
    assert not is_expired(future) and not is_expired(future.replace(tzinfo=None))
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_signup_links.py -v`
Expected: FAIL, no module `cobs.logic.signup_links`

- [ ] **Step 3: Implement**

`signup_token` = `f"{pending_id}.{base64url(hmac_sha256(settings.secret_key, f'{pending_id}:{normalize_email(email)}'))}"`, MAC truncated to 32 bytes. `token_matches` recomputes from `pending.id` and `pending.email` and compares with `hmac.compare_digest`. `is_expired` attaches `timezone.utc` when the value is naive.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_signup_links.py -v`
Expected: PASS (5 passed)

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/logic/signup_links.py backend/tests/test_signup_links.py
git commit -m "derive signup confirmation links from id and address"
```

---

### Task 4: Pure validation helpers extracted from the join path

**Files:**
- Modify: `backend/cobs/routes/tournaments.py` (`resolve_account`)
- Modify: `backend/cobs/logic/players.py` (`add_player_to_tournament`)
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `async def validate_new_account(db, username, password, first_name, last_name) -> None` in `cobs/routes/tournaments.py` (async because of the `username_taken` check; raises the same `422`/`401` as today); `validate_answers(questions: list[SignupQuestion], answers: list[SignupAnswerInput]) -> list[SignupAnswerInput]` in `cobs/logic/players.py` (raises `HTTPException(422, "Bitte alle Anmeldefragen beantworten")`).

- [ ] **Step 1: Write the failing test**

```python
async def test_validate_new_account_rules(db_session):
    from fastapi import HTTPException
    from cobs.routes.tournaments import validate_new_account

    await validate_new_account(db_session, "Anna", "12345678", "A", "B")
    with pytest.raises(HTTPException) as short:
        await validate_new_account(db_session, "Anna", "1234567", "A", "B")
    assert short.value.status_code == 422
    assert short.value.detail == "password: mindestens 8 Zeichen"
    with pytest.raises(HTTPException) as missing:
        await validate_new_account(db_session, "Anna", "12345678", "A", None)
    assert missing.value.detail == "last_name: Field required"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k validate_new_account`
Expected: FAIL, `ImportError: cannot import name 'validate_new_account'`

- [ ] **Step 3: Implement**

Move the "new account" branch of `resolve_account` verbatim into `validate_new_account(db, ...)` (same messages, same order) and call it from `resolve_account`, which keeps its `db.add(user)` + flush. In `players.py`, extract the loop that reads answers into `validate_answers`, returning the non-blank answers in question order; `add_player_to_tournament` keeps rolling back and raising, but now from the helper.

- [ ] **Step 4: Run test to verify it passes, plus the whole suite**

Run: `cd backend && .venv/bin/pytest -q`
Expected: PASS, no previously green test red

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes/tournaments.py backend/cobs/logic/players.py backend/tests/test_mail_confirmation.py
git commit -m "extract account and answer validation from the join path"
```

---

### Task 5: Mail text builders

**Files:**
- Create: `backend/cobs/logic/mail_text.py`
- Test: `backend/tests/test_mail_text.py`

**Interfaces:**
- Produces: `format_deadline(expires_at: datetime) -> str`; `confirmation_subject(tournament_name: str, expires_at: datetime) -> str`; `confirmation_parts(...) -> tuple[str, str]` (plain text, html); `completion_subject(tournament_name: str) -> str`; `completion_parts(...) -> tuple[str, str]`. All builder functions take keyword arguments `tournament_name`, `username`, `url`, `deadline`.

- [ ] **Step 1: Write the failing test**

```python
def test_deadline_is_berlin_time():
    when = datetime(2026, 12, 29, 17, 4, tzinfo=timezone.utc)  # 18:04 Berlin
    assert format_deadline(when) == "29.12.2026, 18:04"


def test_confirmation_subject():
    when = datetime(2026, 12, 29, 17, 4, tzinfo=timezone.utc)
    assert confirmation_subject("Cube Open Potsdam 2027", when) == (
        "Cube Open Potsdam 2027 - bis 29.12.2026, 18:04 bestätigen"
    )


def test_confirmation_body_is_bilingual():
    text, html = confirmation_parts(
        tournament_name="Cube Open Potsdam 2027", username="Anna",
        url="http://x/confirm/1.a", deadline="29.12.2026, 18:04",
    )
    assert "du bist noch nicht ganz für das Cube Open Potsdam 2027 angemeldet;" in text
    assert "- - - English - - -" in text
    assert "you are not quite registered for the Cube Open Potsdam 2027, yet;" in text
    assert "http://x/confirm/1.a" in text and "http://x/confirm/1.a" in html
    assert "Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail." in text


def test_completion_body_lists_what_the_page_offers():
    text, _ = completion_parts(
        tournament_name="Cube Open Potsdam 2027", username="Anna",
        url="http://x/tournament/abc",
    )
    assert "deine Anmeldung zum Cube Open Potsdam 2027 ist vollständig" in text
    assert "Ergebnisse eintragen." in text
    assert "- upload draft pool photos" in text
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_text.py -v`
Expected: FAIL, no module `cobs.logic.mail_text`

- [ ] **Step 3: Implement**

Copy the strings from the spec, section 6 verbatim, including the missing commas and the doubled `!!`. `format_deadline` uses `zoneinfo.ZoneInfo("Europe/Berlin")`. The HTML part is a minimal `<div>` with `<p>` lines and an `<a>` styled as a button; the plain part stays the mail's source of truth.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_text.py -v`
Expected: PASS (4 passed)

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/logic/mail_text.py backend/tests/test_mail_text.py
git commit -m "add bilingual confirmation and completion mail texts"
```

---

### Task 6: Sending, dependency, and Mailpit

**Files:**
- Create: `backend/cobs/logic/mail.py`
- Modify: `backend/pyproject.toml` (add `aiosmtplib>=3.0`)
- Modify: `docker-compose.yml`, `.env.example`, `.env.dev.example`, `backend/Dockerfile`, `backend/Dockerfile.prod`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `async def send_confirmation(tournament: Tournament, *, to: str, username: str, token: str, expires_at: datetime) -> None`; `async def send_completion(tournament: Tournament, *, to: str, username: str) -> None`; both raise `RuntimeError` when the event has no mail account. `confirm_url(token: str) -> str`.

- [ ] **Step 1: Write the failing test**

```python
async def test_send_confirmation_passes_settings(monkeypatch):
    from cobs.logic import mail

    sent = {}

    async def fake_send(account, message):
        sent["account"], sent["message"] = account, message

    monkeypatch.setattr(mail, "_send", fake_send)   # function under test calls it
    tournament = Tournament(name="T", join_code="AAAA1111", area_id=uuid.uuid4(),
                            mail_host="smtp.example.com", mail_port=465,
                            mail_username="username@example.com", mail_password_enc=encrypt_secret("pw"))
    await mail.send_confirmation(tournament, to="anna@example.com", username="Anna",
                                 token="abc.def", expires_at=datetime.now(timezone.utc) + timedelta(hours=48))
    assert sent["account"].host == "smtp.example.com" and sent["account"].password == "pw"
    assert sent["message"].to == "anna@example.com"
    assert "Anmeldung bestätigen" in sent["message"].text or "bestätige" in sent["message"].text
    assert confirm_url("abc.def").startswith("http")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k send_confirmation_passes`
Expected: FAIL, no module `cobs.logic.mail`

- [ ] **Step 3: Implement**

`MailAccount` dataclass (`host`, `port`, `username`, `password`); `Message` dataclass (`to`, `subject`, `text`, `html`). `_send` builds a `multipart/alternative` `EmailMessage` and calls `aiosmtplib.send(..., hostname=..., port=..., username=... or None, password=... or None, use_tls=port == 465)`. `send_confirmation`/`send_completion` decrypt `mail_password_enc`, build text via Task 5, call `_send` and wrap SMTP errors in `RuntimeError`. `confirm_url` returns `f"{settings.public_base_url}/confirm/{token}"`. Regenerate `backend/uv.lock` (`cd backend && .venv/bin/python -m uv lock` or `uv lock`) and add a `mailpit` service to `docker-compose.yml` (`axllent/mailpit`, ports `1025` and `8025`, no auth).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k send_confirmation_passes`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/logic/mail.py backend/pyproject.toml backend/uv.lock docker-compose.yml .env.example .env.dev.example backend/Dockerfile backend/Dockerfile.prod backend/tests/test_mail_confirmation.py
git commit -m "send bilingual confirmation and completion mails over smtp"
```

---

### Task 7: Staging the submission

**Files:**
- Create: `backend/cobs/logic/pending.py`
- Create: `backend/tests/mail_helpers.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `async def start_pending(db, tournament, *, username, password, first_name, last_name, email, answers) -> PendingSignup`;
  `async def delete_expired(db) -> int` (Task 13 uses it);
  `CONFIRMATION_FAILED = "Die Bestätigungsmail konnte nicht verschickt werden. Deine Anmeldung wurde nicht gespeichert."`;
  `def confirmed_with(user: User | None, email: str | None) -> bool`;
  and the three helpers from the Test Fixtures section above.

- [ ] **Step 1: Write the failing tests**

```python
async def test_start_pending_reserves_name_and_mails(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    body = await staged(client, tid, token)
    assert body["email"] == "anna@example.com" and "expires_at" in body
    assert "access_token" not in body
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    assert row.username_key == "anna" and row.expires_at > datetime.now(timezone.utc) + timedelta(hours=47)
    assert [m["to"] for m in mail["confirmations"]] == ["anna@example.com"]


async def test_replace_keeps_deadline_and_changes_link(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    deadline = row.expires_at
    second = await staged(client, tid, token, email="anna@other.com")
    assert second["email"] == "anna@other.com"
    await db_session.refresh(row)
    assert row.expires_at == deadline
    assert mail["confirmations"][-1]["token"] != mail["confirmations"][0]["token"]


async def test_replace_with_wrong_password_does_not_mail(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    await staged(client, tid, token)
    row = (await db_session.execute(select(PendingSignup))).scalars().one()
    deadline = row.expires_at
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": "wrong-password-1",
        "first_name": "A", "last_name": "B", "email": "a@example.com"})
    assert r.status_code == 409
    assert len(mail["confirmations"]) == 1
    await db_session.refresh(row)
    assert row.expires_at == deadline


async def test_failed_send_leaves_no_row(client, db_session, monkeypatch):
    from cobs.logic import mail as mail_module

    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)

    async def explode(*args, **kwargs):
        raise RuntimeError("smtp down")

    monkeypatch.setattr(mail_module, "send_confirmation", explode)
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Anna", "password": PW, "first_name": "A", "last_name": "B",
        "email": "a@example.com"})
    assert r.status_code == 502
    assert r.json()["detail"] == CONFIRMATION_FAILED
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []

```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "start_pending_reserves or replace_keeps or replace_with_wrong or failed_send"`
Expected: FAIL, no module `cobs.logic.pending`

- [ ] **Step 3: Implement**

`start_pending` in this order: `delete_expired`; resolve the account (`find_user_by_login_name`; when it exists `verify_password` → `401 "Invalid password"`, otherwise `validate_new_account` from Task 4 and `hash_password`); look up the pending row by `(tournament_id, username_key)`; if it exists and `verify_password(password, row.password_hash)` fails → `409 NAME_TAKEN_IN_TOURNAMENT`; validate `email` (blank → `422 "email: Bitte Mailadresse angeben"`); `validate_answers`; write the fields (`user_id`, `password_hash`, `first_name`, `last_name`, normalized `email`, serialized `answers`, and `expires_at = now + hours` **only when creating**); `await db.flush()`; `await mail.send_confirmation(...)`; on `RuntimeError` → `await db.rollback()` then `502 CONFIRMATION_FAILED`. It only flushes; the caller commits. `confirmed_with` returns true when the user exists, `email_confirmed_at` is set and `normalize_email(user.email or "") == normalize_email(email or "")`.

`tests/mail_helpers.py` sets the event up through the API: create a cube and a tournament (like `casual_helpers`), `PUT /mail-settings` with host `smtp.example.com`, port 465, username `username@example.com`, password `app-pw`, then `PATCH /tournaments/{id}` with `require_email: true` and two questions; `fake_mail` replaces `cobs.logic.mail.send_confirmation` / `send_completion` with collectors and returns the dict.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "start_pending_reserves or replace_keeps or replace_with_wrong or failed_send"`
Expected: PASS (4 passed)

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/logic/pending.py backend/tests/mail_helpers.py backend/tests/test_mail_confirmation.py
git commit -m "stage unconfirmed signups with reserved names"
```

---

### Task 8: The four join paths stage instead of joining

**Files:**
- Modify: `backend/cobs/schemas/tournament.py`, `backend/cobs/schemas/join_link.py`
- Modify: `backend/cobs/routes/tournaments.py`, `backend/cobs/routes/join_links.py`
- Create: `backend/cobs/schemas/signup.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Consumes: `start_pending`, `confirmed_with` (Task 7).
- Produces: `PendingSignupResponse(email: str, expires_at: datetime)`; `email: str | None = None` on `JoinTournamentRequest`, `JoinByCodeRequest`, `AccountJoinRequest` and the new `LoggedInJoinRequest` used by `POST /join-links/{token}/me`. Each of the four routes returns `202` with `PendingSignupResponse` when staging.

- [ ] **Step 1: Write the failing test**

```python
async def test_all_four_join_paths_stage(client, monkeypatch):
    ah = await admin_headers(client)
    fake_mail(monkeypatch)

    tid, token = await make_mail_tournament(client, ah)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join", json={
        "join_code": code, "username": "Anna", "password": PW,
        "first_name": "A", "last_name": "B", "email": "a@example.com"})
    assert r.status_code == 202 and "access_token" not in r.json()

    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/account", json={
        "username": "Bea", "password": PW, "first_name": "B", "last_name": "C",
        "email": "b@example.com"})
    assert r.status_code == 202 and "access_token" not in r.json()

    # The authenticated paths use the admin's own name, so each needs its own event.
    tid, token = await make_mail_tournament(client, ah)
    code = (await client.get(f"/tournaments/{tid}")).json()["join_code"]
    r = await client.post("/tournaments/join-by-code", headers=ah,
                          json={"join_code": code, "email": "admin@example.com"})
    assert r.status_code == 202 and "tournament_id" not in r.json()

    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/me", headers=ah,
                          json={"email": "admin@example.com"})
    assert r.status_code == 202 and "tournament_id" not in r.json()


async def test_guests_are_refused_on_mail_events(client):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    r = await client.post(f"/join-links/{token}/guests", json={"username": "Bo"})
    assert r.status_code == 400
    assert r.json()["detail"] == "Gäste können bei diesem Event nicht teilnehmen"


async def test_confirmed_account_with_same_address_joins_instantly(client):
    ...  # set email + email_confirmed_at on a registered account, then join with it
    assert r.status_code == 200 and "access_token" in r.json()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "four_join_paths or guests_are_refused or confirmed_account"`
Expected: FAIL, 200 instead of 202 / no email field

- [ ] **Step 3: Implement**

In each route, before the normal join: `if tournament.require_email and not confirmed_with(await find_user_by_login_name(db, body.username), body.email)` (for the two authenticated paths use the `user` dependency instead of a lookup) → `row = await start_pending(...)`, `await db.commit()`, `return JSONResponse(status_code=202, content=PendingSignupResponse(email=row.email, expires_at=row.expires_at).model_dump(mode="json"))`. Guest route: `if tournament.require_email: raise HTTPException(400, "Gäste können bei diesem Event nicht teilnehmen")` before anything else.

- [ ] **Step 4: Run test to verify it passes, plus the whole suite**

Run: `cd backend && .venv/bin/pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes backend/cobs/schemas backend/tests/test_mail_confirmation.py
git commit -m "stage join requests on email-enforced events"
```

---

### Task 9: Confirmation endpoint and completion mail

**Files:**
- Create: `backend/cobs/routes/signup_confirmations.py`
- Modify: `backend/cobs/app.py` (include the router)
- Modify: `backend/cobs/schemas/signup.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Consumes: `add_player_to_tournament`, `registration_open`, `mail.send_completion`.
- Produces: `load_pending_by_token(db, token) -> PendingSignup` in `logic/pending.py` (created here); `ConfirmResponse(access_token: str, token_type: str = "bearer", user_id: uuid.UUID, tournament_id: uuid.UUID)`; `POST /signup-confirmations/{token}`.

- [ ] **Step 1: Write the failing tests**

```python
async def test_confirm_creates_player_answers_votes_and_mails(client, db_session, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    mail = fake_mail(monkeypatch)
    link = mail["confirmations"][-1]["token"] if (await staged(client, tid, token)) else None
    r = await client.post(f"/signup-confirmations/{link}")
    assert r.status_code == 200 and r.json()["tournament_id"] == tid
    me = await client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["username"] == "Anna" and me.json()["email"] == "anna@example.com"
    players = (await client.get(f"/tournaments/{tid}")).json()["players"]
    assert [p["username"] for p in players] == ["Anna"]
    assert [m["to"] for m in mail["completions"]] == ["anna@example.com"]
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []


async def test_second_confirm_is_410(client, monkeypatch):
    ...  # confirm once, then the same link again -> 410


async def test_expired_row_is_410_with_naive_datetime(client, db_session, monkeypatch):
    ...  # UPDATE pending_signups SET expires_at = datetime.utcnow() - 1h (naive), then confirm
    assert r.status_code == 410
    assert (await db_session.execute(select(PendingSignup))).scalars().all() == []


async def test_token_of_other_row_is_404(client, monkeypatch):
    ...  # confirm row A, then try the link of a row that was deleted -> 404


async def test_confirm_when_closed_is_400_and_drops_row(client, db_session, monkeypatch):
    ...  # create a draft after staging, then confirm
    assert r.status_code == 400 and r.json()["detail"] == "Anmeldung ist geschlossen"


async def test_tampered_token_is_404(client, monkeypatch):
    ...  # swap the MAC half of a real link -> 404, row still present
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "confirm_creates or second_confirm or expired_row or token_of_other or confirm_when_closed or tampered"`
Expected: FAIL, 404 on the endpoint

- [ ] **Step 3: Implement**

`load_pending_by_token` in `logic/pending.py`: parse the id (`404 "Link ungültig"`), load the row (`404`), `token_matches` (`404`). Route: expired → delete, commit, `410 "Link ist abgelaufen"`; `registration_open` false → delete, commit, `400 "Anmeldung ist geschlossen"`; create the user when `user_id` is null (`User(username=..., password_hash=..., first_name=..., last_name=..., email=..., email_confirmed_at=now)`), else set `user.email` and `user.email_confirmed_at`; `add_player_to_tournament` with the stored answers; delete the row; commit; broadcast when created; `mail.send_completion` inside `try/except Exception` with `logger.exception`; return the token.

- [ ] **Step 4: Run tests to verify they pass, plus the whole suite**

Run: `cd backend && .venv/bin/pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes/signup_confirmations.py backend/cobs/app.py backend/cobs/logic/pending.py backend/cobs/schemas/signup.py backend/tests/test_mail_confirmation.py
git commit -m "confirm staged signups and mail the completion notice"
```

---

### Task 10: Read models for the public pages

**Files:**
- Modify: `backend/cobs/routes/tournaments.py` (`join_questions`, `get_tournament`)
- Modify: `backend/cobs/routes/join_links.py` (`join_link_info`)
- Modify: `backend/cobs/schemas/tournament.py`, `backend/cobs/schemas/join_link.py`, `backend/cobs/schemas/auth.py`, `backend/cobs/routes/auth.py` (`build_user_response`)
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `JoinQuestions(questions: list[SignupQuestionResponse], email_required: bool)`; `JoinLinkInfo.email_required`; `UserResponse.email: str | None`; `TournamentResponse.require_email` and `TournamentResponse.confirm_expiry_hours`.

- [ ] **Step 1: Write the failing test**

```python
async def test_join_questions_reports_email_required(client):
    ...  # mail-enforced event with one question
    r = await client.get(f"/tournaments/join-questions?join_code={code}")
    assert r.status_code == 200
    assert r.json()["email_required"] is True and len(r.json()["questions"]) == 1


async def test_join_link_info_reports_email_required(client): ...
async def test_me_returns_email(client): ...
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "join_questions_reports or join_link_info_reports or me_returns"`
Expected: FAIL, `email_required` missing

- [ ] **Step 3: Implement**

Change `join_questions`'s `response_model` to `JoinQuestions` and return both fields; add `email_required=tournament.require_email` to `JoinLinkInfo`; add `email` to `UserResponse` and fill it in `build_user_response`; add `require_email` and `confirm_expiry_hours` to `TournamentResponse` and to the five hand-built `TournamentResponse(...)` constructions in `routes/tournaments.py` (`list_tournaments`, `create_tournament`, `my_tournaments`, `get_tournament`, `update_tournament`).

- [ ] **Step 4: Run test to verify it passes, plus the whole suite**

Run: `cd backend && .venv/bin/pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes backend/cobs/schemas backend/tests/test_mail_confirmation.py
git commit -m "expose email requirement and stored address to the client"
```

---

### Task 11: Admin pending list and delete

**Files:**
- Modify: `backend/cobs/routes/tournaments.py`
- Modify: `backend/cobs/schemas/signup.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `PendingSignupInfo(id, username, email, expires_at)`; `GET /tournaments/{id}/pending-signups`; `DELETE /tournaments/{id}/pending-signups/{pending_id}` → 204.

- [ ] **Step 1: Write the failing test**

```python
async def test_manager_lists_and_deletes_pending(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    await staged(client, tid, token)
    r = await client.get(f"/tournaments/{tid}/pending-signups", headers=ah)
    assert [p["username"] for p in r.json()] == ["Anna"]
    assert set(r.json()[0]) == {"id", "username", "email", "expires_at"}
    pid = r.json()[0]["id"]
    assert (await client.delete(f"/tournaments/{tid}/pending-signups/{pid}", headers=ah)).status_code == 204
    assert (await client.get(f"/tournaments/{tid}/pending-signups", headers=ah)).json() == []
    # the name is free again: the same name stages again, even with another password
    again = await staged(client, tid, token, password="another-pass-1")
    assert again["email"] == "anna@example.com"


async def test_pending_list_is_manager_only(client, monkeypatch):
    ah = await admin_headers(client)
    tid, token = await make_mail_tournament(client, ah)
    fake_mail(monkeypatch)
    await staged(client, tid, token)
    reg = await client.post("/auth/register", json={
        "username": "Player", "password": PW, "first_name": "P", "last_name": "Q"})
    ph = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    assert (await client.get(f"/tournaments/{tid}/pending-signups", headers=ph)).status_code == 403
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "manager_lists_and_deletes or pending_list_is_manager"`
Expected: FAIL, 404

- [ ] **Step 3: Implement**

Both routes depend on `require_tournament_manager` (which already 404s unknown tournaments). List joins nothing, filters `expires_at > now()`, orders by `created_at`. Delete is `db.get` + 404 when missing + `await db.commit()` + `Response(status_code=204)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "manager_lists_and_deletes or pending_list_is_manager"`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes/tournaments.py backend/cobs/schemas/signup.py backend/tests/test_mail_confirmation.py
git commit -m "let managers list and discard pending signups"
```

---

### Task 12: Admin mail settings and the email toggle

**Files:**
- Modify: `backend/cobs/routes/tournaments.py`
- Modify: `backend/cobs/schemas/signup.py`, `backend/cobs/schemas/tournament.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Produces: `MailSettings(host, port, username, password_set: bool)`; `MailSettingsUpdate(host: str | None, port: int | None, username: str | None, password: str | None)`; `GET /tournaments/{id}/mail-settings`; `PUT /tournaments/{id}/mail-settings`; `TournamentUpdate.require_email`, `TournamentUpdate.confirm_expiry_hours` (both `int | None` / `bool | None`, with `confirm_expiry_hours` in `ge=1, le=720`).

- [ ] **Step 1: Write the failing test**

```python
async def test_mail_settings_roundtrip_keeps_password_secret(client):
    ah = await admin_headers(client)
    put = await client.put(f"/tournaments/{tid}/mail-settings", headers=ah, json={
        "host": "smtp.example.com", "port": 465, "username": "username@example.com", "password": "app-pw"})
    assert put.status_code == 200 and put.json() == {
        "host": "smtp.example.com", "port": 465, "username": "username@example.com", "password_set": True}
    get = await client.get(f"/tournaments/{tid}/mail-settings", headers=ah)
    assert "app-pw" not in get.text
    # omitting the password keeps it: PUT without "password" -> password_set still True


async def test_require_email_needs_mail_settings(client):
    ...  # PATCH {"require_email": true} without settings -> 422


async def test_mail_settings_are_not_public(client):
    detail = (await client.get(f"/tournaments/{tid}")).json()
    assert "mail_host" not in detail and "mail_username" not in detail
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k "mail_settings or require_email_needs"`
Expected: FAIL, 405/404

- [ ] **Step 3: Implement**

`PUT` requires the manager, validates `port` (1..65535) and stores `host`/`port`/`username` as given (blank → NULL) and `password` (when provided and non-empty) through `encrypt_secret`. `GET` reports `password_set = mail_password_enc is not None`. In `update_tournament`, before applying the patch: `required_mail = body.require_email if "require_email" in body.model_fields_set else tournament.require_email`; if `required_mail and not tournament.mail_configured` → `422 "require_email: erst Mailkonto einrichten"`. Add the two fields to the loop that sets attributes (`confirm_expiry_hours` clamps nothing; Pydantic validates the range).

- [ ] **Step 4: Run test to verify it passes, plus the whole suite**

Run: `cd backend && .venv/bin/pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/routes/tournaments.py backend/cobs/schemas backend/tests/test_mail_confirmation.py
git commit -m "add per-event mail settings and the email requirement toggle"
```

---

### Task 13: Expiry sweep in the lifespan

**Files:**
- Modify: `backend/cobs/app.py`
- Test: `backend/tests/test_mail_confirmation.py`

**Interfaces:**
- Consumes: `pending.delete_expired(db) -> int`.
- Produces: an async lifespan that starts `_sweep_loop()` and cancels it on shutdown.

- [ ] **Step 1: Write the failing test**

```python
async def test_delete_expired_removes_only_expired(db_session):
    now = datetime.now(timezone.utc)
    T = uuid.uuid4()
    db_session.add_all([
        PendingSignup(tournament_id=T, username="Anna", username_key="anna",
                      password_hash="x", email="a@example.com", answers=[],
                      expires_at=now - timedelta(minutes=1)),
        PendingSignup(tournament_id=T, username="Zoe", username_key="zoe",
                      password_hash="x", email="z@example.com", answers=[],
                      expires_at=now + timedelta(minutes=1)),
    ])
    await db_session.flush()
    assert await pending.delete_expired(db_session) == 1
    remaining = (await db_session.execute(select(PendingSignup))).scalars().all()
    assert [r.username for r in remaining] == ["Zoe"]
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k delete_expired`
Expected: FAIL, `AttributeError: module has no attribute 'delete_expired'`

- [ ] **Step 3: Implement**

`delete_expired` executes one `DELETE ... WHERE expires_at < :now` and returns `result.rowcount`. In `create_app`, pass `lifespan=lifespan` to `FastAPI(...)` where `lifespan` starts `asyncio.create_task(_sweep_loop())`, yields, and cancels the task. `_sweep_loop` opens a session through `get_db`'s session factory, calls `delete_expired`, commits, and sleeps `settings.confirm_sweep_seconds`; wrap each iteration in `try/except Exception: logger.exception(...)` so one failure does not end the loop.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && .venv/bin/pytest tests/test_mail_confirmation.py -v -k delete_expired && .venv/bin/pytest -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/cobs/app.py backend/tests/test_mail_confirmation.py
git commit -m "delete expired pending signups in a background loop"
```

---

### Task 14: Frontend types, flow state and the email field

**Files:**
- Modify: `frontend/src/api/types.ts`
- Modify: `frontend/src/hooks/useSignupFlow.ts`
- Modify: `frontend/src/components/SignupQuestionsStep.tsx`
- Modify: `frontend/src/pages/JoinPage.tsx`, `frontend/src/pages/JoinLinkPage.tsx`
- Modify: `frontend/src/i18n/de.json`, `frontend/src/i18n/en.json`
- Test: `frontend/src/components/SignupQuestionsStep.test.tsx` (new), `frontend/src/pages/JoinPage.test.tsx` (extend)

**Interfaces:**
- Produces: `PendingSignupResponse`, `JoinQuestions`, `PendingSignupInfo`, `MailSettings` types; `Tournament.require_email: boolean` and `Tournament.confirm_expiry_hours: number`; `User.email: string | null`; `useSignupFlow(...)` additionally returns `email`, `setEmail`, `emailRequired`, `pending: {email: string; expires_at: string} | null`, `showPending(pending)`, and `begin(questions, emailRequired: boolean): boolean` (returns true for `[]` when `emailRequired`); `SignupQuestionsStep` props `emailRequired`, `email`, `onEmailChange`.

- [ ] **Step 1: Write the failing test**

```tsx
// Same house pattern as JoinPage.test.tsx: renderWithProviders, apiFetch mocked.
it("asks for the mail address before the organizer's questions", () => {
  renderWithProviders(<SignupQuestionsStep questions={[textQuestion]} answers={{}} missingIds={[]}
    error="" loading={false} submitLabel="Join" emailRequired email="anna@example.com"
    onEmailChange={() => {}} onAnswersChange={() => {}} onBack={() => {}} onSubmit={() => {}} />);
  expect(screen.getByLabelText("Mailadresse")).toHaveValue("anna@example.com");
});

it("hides the mail field when the event does not require one", () => { ... });

it("submits without any question when only the address is required", async () => {
  // JoinPage test: join-questions answers {questions: [], email_required: true}
  // -> the questions step appears, filled address, submit posts the join
});

it("shows the localised text when the mail could not be sent", async () => {
  // JoinPage test: the join POST rejects with new ApiError(502, <german detail>)
  expect(await screen.findByText(de.join.confirmMailFailed)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx vitest run src/components/SignupQuestionsStep.test.tsx`
Expected: FAIL, unknown prop / no field

- [ ] **Step 3: Implement**

`SignupQuestionsStep` renders the address field first (label `join.emailLabel`, hint `join.emailHint`), then the questions. `useSignupFlow` holds the three new states; `begin` overwrites `emailRequired` and clears `pending`; `run` maps `ApiError.status === 502` to `t("join.confirmMailFailed")` instead of showing the server's German `detail`. Add the i18n keys from the spec (`join.emailLabel`, `join.emailHint`, `join.confirmMailFailed`, and the `join.pending*` keys from Task 15 so the files are touched once). Both pages initialise the field from `useAuth().user?.email ?? ""` (D23: pre-fill only for logged-in users), pass the three new props to `SignupQuestionsStep`, and send `email` in every join body.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx vitest run src/components/SignupQuestionsStep.test.tsx src/pages/JoinPage.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api/types.ts frontend/src/hooks/useSignupFlow.ts frontend/src/components/SignupQuestionsStep.tsx frontend/src/i18n frontend/src/components/SignupQuestionsStep.test.tsx frontend/src/pages/JoinPage.test.tsx
git commit -m "ask for a mail address on email-enforced events"
```

---

### Task 15: The staging screen and resend

**Files:**
- Create: `frontend/src/components/SignupPendingStep.tsx`
- Create: `frontend/src/utils/deadline.ts`
- Modify: `frontend/src/pages/JoinPage.tsx`, `frontend/src/pages/JoinLinkPage.tsx`
- Test: `frontend/src/components/SignupPendingStep.test.tsx` (new), `frontend/src/pages/JoinPage.test.tsx`

**Interfaces:**
- Consumes: `pending` from `useSignupFlow`.
- Produces: `SignupPendingStep({ email, expiresAt, onResend, loading, error })`; `formatDeadline(iso: string): string` (`dd.MM.yyyy, HH:mm` in `Europe/Berlin`, always `de-DE`); `hoursUntil(iso: string): number`.

- [ ] **Step 1: Write the failing test**

```tsx
it("shows the address, the deadline and the resend button", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T17:04:00Z"));   // 48 h before the deadline
  renderWithProviders(<SignupPendingStep email="anna@example.com" expiresAt="2026-12-29T17:04:00Z"
    onResend={() => {}} loading={false} error="" />);
  expect(screen.getByText(/Mail an anna@example.com geschickt/)).toBeInTheDocument();
  expect(screen.getByText(/29.12.2026, 18:04/)).toBeInTheDocument();
  expect(screen.getByText(/innerhalb von 48h/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeInTheDocument();
  vi.useRealTimers();
});

it("posts the join again on resend", async () => { ... });  // JoinPage test with a 202 first
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx vitest run src/components/SignupPendingStep.test.tsx`
Expected: FAIL, module not found

- [ ] **Step 3: Implement**

The component renders the five `join.pending*` strings; `hoursUntil` is `Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 3_600_000))`. In both pages, after the join `apiFetch`, `if ("expires_at" in res) { signup.showPending(res); return; }`; the resend handler re-runs the same submit function that produced the response, keeping the form values in state. `JoinLinkPage` also hides the guest option when `info.email_required`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx vitest run src/components/SignupPendingStep.test.tsx src/pages/JoinPage.test.tsx src/pages/JoinLinkPage.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/SignupPendingStep.tsx frontend/src/utils/deadline.ts frontend/src/pages frontend/src/components/SignupPendingStep.test.tsx
git commit -m "show the staging screen with the resend action"
```

---

### Task 16: The confirmation page

**Files:**
- Create: `frontend/src/pages/ConfirmPage.tsx`
- Modify: `frontend/src/routes.ts` (`PUBLIC_ROUTES.confirm = "/confirm/:token"`), `frontend/src/App.tsx`
- Modify: `frontend/src/api/client.ts` (`isAuthInputPath` gains `/^\/signup-confirmations\//`)
- Modify: `frontend/src/i18n/de.json`, `frontend/src/i18n/en.json` (the five `join.confirm*` keys from the spec)
- Test: `frontend/src/pages/ConfirmPage.test.tsx`

**Interfaces:**
- Consumes: `POST /signup-confirmations/{token}`.
- Produces: a public page that shows a button, then either logs in and navigates to `/tournament/{id}` or shows one of `join.confirmInvalid` / `join.confirmDone` / `join.confirmClosed`.

- [ ] **Step 1: Write the failing test**

```tsx
// House pattern: MemoryRouter with the real route, apiFetch and useAuth mocked.
function renderAt(url: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MantineProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes><Route path="/confirm/:token" element={<ConfirmPage />} /></Routes>
        </MemoryRouter>
      </MantineProvider>
    </I18nextProvider>
  );
}

it("confirms only on the button, then stores the token", async () => {
  renderAt("/confirm/abc.def");
  expect(mockFetch).not.toHaveBeenCalled();   // mounting never confirms
  mockFetch.mockResolvedValue({ access_token: "jwt", user_id: "u1", tournament_id: "tid" });
  await userEvent.click(screen.getByRole("button", { name: "Jetzt bestätigen" }));
  expect(mockFetch).toHaveBeenCalledWith("/signup-confirmations/abc.def", { method: "POST" });
  expect(setToken).toHaveBeenCalledWith("jwt");
});

it.each([[410, "Dieser Link ist ungültig oder abgelaufen."], [400, "Die Anmeldung ist geschlossen."]])(
  "shows the message for %i", async (status, text) => {
    mockFetch.mockRejectedValue(new ApiError(status, null));
    renderAt("/confirm/abc.def");
    await userEvent.click(screen.getByRole("button", { name: "Jetzt bestätigen" }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx vitest run src/pages/ConfirmPage.test.tsx`
Expected: FAIL, module not found

- [ ] **Step 3: Implement**

The page reads `useParams().token`, renders the four `join.confirm*` strings, and on click posts, calls `setToken(access_token)` from `useAuth`, then `navigate(`/tournament/${tournament_id}`)`. Add the route inside the public block of `App.tsx` and the path to `PUBLIC_ROUTES` so a 401 there does not trigger the login redirect.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx vitest run src/pages/ConfirmPage.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/ConfirmPage.tsx frontend/src/pages/ConfirmPage.test.tsx frontend/src/routes.ts frontend/src/api/client.ts frontend/src/App.tsx
git commit -m "add the confirmation page"
```

---

### Task 17: Admin tab and mail settings card

**Files:**
- Create: `frontend/src/components/admin/PendingSignupsCard.tsx`
- Create: `frontend/src/components/admin/MailSettingsCard.tsx`
- Modify: `frontend/src/pages/admin/AdminTournament.tsx`
- Modify: `frontend/src/i18n/de.json`, `frontend/src/i18n/en.json`
- Test: `frontend/src/components/admin/PendingSignupsCard.test.tsx`, `frontend/src/components/admin/MailSettingsCard.test.tsx`

**Interfaces:**
- Consumes: `GET/DELETE /tournaments/{id}/pending-signups`, `GET/PUT /tournaments/{id}/mail-settings`, `PATCH /tournaments/{id}`.
- Produces: a `pending` tab (table: Name, Mailadresse, Läuft ab + Löschen behind the confirm-dialog pattern) and a card in the overview tab holding `require_email`, `confirm_expiry_hours`, host/port/username/password.

- [ ] **Step 1: Write the failing tests**

```tsx
it("lists pending signups and deletes behind a confirmation", async () => { ... });
it("shows an empty state", async () => { ... });
it("disables the require_email toggle until a host is set", async () => { ... });
it("keeps the password when the field is left empty", async () => {
  // PUT body has no "password" key
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && npx vitest run src/components/admin/PendingSignupsCard.test.tsx src/components/admin/MailSettingsCard.test.tsx`
Expected: FAIL, modules not found

- [ ] **Step 3: Implement**

`PendingSignupsCard` uses `useApi` + `refetch` like `SignupAnswersTable`, and `ModalsProvider`-free local state for the confirm dialog (follow `DropConfirmModal`'s pattern). `MailSettingsCard` loads `mail-settings`, keeps the password field empty with the `mailPasswordSet` hint, PUTs only non-empty password, and PATCHes `require_email` / `confirm_expiry_hours`. Register the tab in `AdminTournament`'s `Tabs.List`/`Panels` next to `answers`.

- [ ] **Step 4: Run tests to verify they pass, then the frontend suite and typecheck**

Run: `cd frontend && npx vitest run && npm run typecheck`
Expected: PASS, no type errors

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/admin frontend/src/pages/admin/AdminTournament.tsx frontend/src/i18n
git commit -m "show pending signups and mail settings to event managers"
```

---

### Task 18: Failcases and the end-to-end sanity run

**Files:**
- Modify: `failcases.md` (not git-tracked; create if missing)
- Test: manual

**Interfaces:** none.

- [ ] **Step 1: Append the six cases**

Copy section 7 of `docs/mail-confirmation-design.md` verbatim, numbered after the existing entries, each with its case / likelihood / complexity paragraph.

- [ ] **Step 2: Run both suites**

Run: `cd backend && .venv/bin/pytest -q` and `cd frontend && npx vitest run && npm run typecheck`
Expected: PASS

- [ ] **Step 3: Manual happy path with Mailpit**

```
docker compose up -d db mailpit
cd backend && .venv/bin/alembic upgrade head && .venv/bin/uvicorn cobs.app:app --reload &
cd frontend && npm run dev
```
As admin: create an event, set the mail account to host `localhost`, port `1025`, no username/password, switch `require_email` on, keep 48 h. Open the join link in a private window, sign up with a name and an address, confirm the staging screen appears, open <http://localhost:8025>, click the button in the mail, confirm the player appears in the event and the completion mail arrives.

- [ ] **Step 4: Commit**

```bash
git add docs/mail-confirmation-design.md plan-mail-confirmation.md
git commit -m "document mail confirmation design, plan and failcases"
```
