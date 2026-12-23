# Mail confirmation for event signups — design decisions

Status: settled in a grilling session on 2026-12-22. Nothing here is open; the
implementation plan (`plan-mail-confirmation.md`) executes this document.

## 1. Goal

A player who signs up for an event that requires an email address is **not yet a
player**. The server stores the submission in a staging table, mails a
confirmation link, and only creates the account, the tournament player, the
signup answers and the neutral votes when the link is clicked. Clicking logs the
player in and sends a completion mail.

Only events that switch the requirement on are affected. Guests, returning
confirmed accounts and every non-enforced event behave exactly as today.

## 2. Decisions

Each decision is final; the rationale is here so the implementer does not
re-litigate it.

**D1 — Email is an account attribute, not a signup question.**
`User.email` (nullable) plus `User.email_confirmed_at`. The per-event switch is
`Tournament.require_email`. When on, the signup form renders one system field
before the organizer's questions; it is not a `SignupQuestion` row, so it cannot
be deleted, renamed, made optional or duplicated, and it cannot be confused with
an organizer-defined `kind="email"` question, which stays available.

**D2 — Staging table, no player rows before confirmation.**
`PendingSignup` holds the whole submission. Nothing about an unconfirmed person
exists in `tournament_players`, `users`, answers or votes, so every existing
query (public standings, player lists, pod sizes, vote counts) is unaffected and
needs no "confirmed" filter. Unconfirmed people cannot see event details or vote
because they have no account and therefore no session.

**D3 — No session before confirmation.**
The join endpoints answer `202` with `{email, expires_at}` instead of a token.
The success screen replaces the form. Confirmation is the only way in.

**D4 — Who needs confirmation: new accounts and unconfirmed accounts.**
An account with `email_confirmed_at` set joins instantly when the submitted
address matches its stored address (compared normalized). Everyone else — a
brand-new account, an account that never confirmed, or a confirmed account that
entered a different address — goes through the pending path.

**D5 — Guests are refused on mail-enforced events.**
A guest has a random password and no address. `POST /join-links/{token}/guests`
answers `400 "Gäste können bei diesem Event nicht teilnehmen"`, and
`JoinLinkInfo` carries `email_required` so the join-link page hides the guest
option.

**D6 — Only brand-new signups are gated, and guests are gated only by refusal.**
Logged-in joins and join-code joins follow the same rule as D4 — there is no
path that bypasses the gate.

**D7 — Names are reserved while pending.**
`PendingSignup.username_key = username.strip().lower()` with a unique constraint
on `(tournament_id, username_key)`, and the existing
`name_taken_in_tournament` check for real players. A name held by someone else's
pending row answers `409 "Name ist in diesem Turnier schon vergeben"`; the
message must not reveal who holds it. Expired rows are deleted before the check,
which frees their names.

**D8 — Resubmit replaces, and never moves the deadline.**
A second submit with the same username *and* the same password (verified against
the stored hash) is treated as the same person: it overwrites email, names and
answers, keeps `expires_at` from the first submit, and mints the link from the
(new) address (D10). A different password answers 409. This gives typo
correction, a working resend, and the organizer's retry after a broken mail
account — without letting anyone keep a seat warm, because the clock never
restarts.

**D9 — No cooldown on resend.**
The resend button resubmits the form. Hammering it cannot hurt the server (one
bcrypt verify plus one SMTP call per press); the risk is mail reputation, which
is a failcase, not code.

**D10 — The link is derived, not stored.**
`token = f"{pending.id}.{base64url(hmac_sha256(secret_key, f'{pending.id}:{email}'))}"`.
The same address always reproduces the same link (so every mail sent to that
address works), a changed address yields a different link (so a mail sent to the
old address cannot confirm the new one), and nothing secret is stored in the
database. The id is visible; the MAC makes it unforgeable. `secret_key` rotation
invalidates all pending links — it already invalidates stored mail passwords
(D14).

**D11 — Expiry.**
`Tournament.confirm_expiry_hours`, integer, default `48`, snapshot into
`PendingSignup.expires_at` when the row is created. Later changes to the event's
value never affect existing rows. `expires_at` is the only source of truth:
confirmation rejects an expired row (`410`), the name check ignores expired rows.

**D12 — Expiry cleanup is a loop, not a per-row alarm.**
A single coroutine started in the FastAPI lifespan wakes every 60 s and deletes
expired rows across all events. It is a query, not a sleeping task, so restarts
and redeploys are harmless. It performs no other work; mailing the next person
in line belongs to the waiting-list feature.

**D13 — Every event configures its own mail account.**
`Tournament.mail_host`, `mail_port`, `mail_username`, `mail_password_enc`. The
mail is sent from that account, so the From address is the account's own
address — there is no separate From field and no Reply-To. Posteo accepts only
the account's own address or one of its aliases as From, so a free-text From is
not a feature, it is a bug. An event is "mail configured" when `mail_host` is
set; `mail_username`/`mail_password_enc` empty means SMTP without
authentication, which is how the local Mailpit container works.

**D14 — The stored mail password is encrypted.**
AES-GCM with a key derived from the new `COBS_SECRET_KEY`. A Posteo app password
unlocks the whole mailbox over IMAP, so plaintext in a database dump or backup
is not acceptable. The password is write-only: no response ever contains it, the
admin form shows only "set"/"not set".

**D15 — The email requirement cannot be switched on without a mail account.**
`PATCH /tournaments/{id}` with `require_email=true` and no `mail_host` answers
`422`. The admin UI disables the toggle with a hint until settings exist.

**D16 — Mail settings are read only when a mail is sent.**
Changing the account never invalidates pending rows, and pending rows never need
a mail to confirm — only to resend.

**D17 — Sending is one seam.**
`cobs/logic/mail.py` exposes `send_confirmation(...)` and `send_completion(...)`;
both build their text from `cobs/logic/mail_text.py` and hand it to one SMTP
send helper. Swapping SMTP for a transactional API later touches one file. Mail
is sent with `aiosmtplib` (async, so a slow server cannot stall the event loop);
port 465 uses implicit TLS, every other port uses STARTTLS.

**D18 — A failed send leaves no row.**
If the confirmation mail cannot be sent, the pending row is rolled back and the
join answers `502` with a German `detail` that names no address; the join
screens replace it with `join.confirmMailFailed` in the UI language. A failure of
the *completion* mail is only logged: the player is registered, that must not be
undone.

**D19 — Expiry never mails anybody.**
An expired confirmation row disappears silently. No "your signup expired" mail.

**D20 — The admin pending tab is read-and-delete.**
Managers (`require_tournament_manager`) see username, email, submitted at and
expires at, and can delete a row behind a confirm dialog. Deleting is silent (no
mail), frees the name immediately, and is the manual recovery path when someone
mistyped their address *and* forgot their password. No resend, no edit.

**D21 — Copy language.**
Mails are bilingual in one message (German, separator, English). App screens
follow the UI language toggle. Subjects are German only. The word is "Mail", never
"E-Mail". The organizer is "die Turnierleitung". The deadline format is
`29.12.2026, 18:04` (`dd.MM.yyyy, HH:mm`, Europe/Berlin) in both languages.

**D22 — Existing accounts confirm once.**
No account has an email today, so the first mail-enforced event makes every
returning player enter an address and confirm. That is intended: the gate is for
everybody.

**D23 — Known consequence: anonymous confirmed players retype their address.**
Pre-filling needs a known account, and the anonymous join form (`/join`) resolves
the account only at submit. So a confirmed player joining without being logged in
must type the address again; the same address (normalized, case-insensitive)
joins instantly, a different one triggers a fresh confirmation, which the success
screen's own instructions recover immediately (D8). Pre-filling happens only for
logged-in users (`/auth/me` now carries `email`). Rejected alternative: extend
`join-check` to return the resolved account's address so the field can be
pre-filled — it would leak the address to anyone who knows the password and buys
nothing on the join-link page, which has no check step at all.

**D24 — Not in scope.**
The waiting list (`concept-waiting-list.md`): no waiting rows, no seat
accounting, no "next in line" mailing, no payment tracking. The staging table and
the 60 s loop are the two places that feature will extend.

## 3. Data model

```
users
  email                 varchar(254)  null     -- normalized: strip().lower()
  email_confirmed_at    timestamptz   null

tournaments
  require_email         bool     not null default false
  confirm_expiry_hours  int      not null default 48
  mail_host             varchar(255) null          -- "configured" == not null
  mail_port             int          null
  mail_username         varchar(255) null
  mail_password_enc     text         null          -- AES-GCM, base64url(nonce+ct)

pending_signups                                   -- new table
  id                    uuid pk
  tournament_id         uuid  fk tournaments(id) on delete cascade
  user_id               uuid  fk users(id) on delete cascade, null  -- existing account
  username              varchar(50)  not null
  username_key          varchar(50)  not null      -- strip().lower(), reservation
  password_hash         varchar(255) not null      -- existing account's hash or the new one
  first_name            varchar(100) null
  last_name             varchar(100) null
  email                 varchar(254) not null      -- normalized
  answers               json         not null      -- [{"question_id": "...", "text": "..."}]
  expires_at            timestamptz  not null
  created_at, updated_at
  unique (tournament_id, username_key)
```

Migration: one new revision, `down_revision = "f4b7d1c9a2e3"` (current head).

## 4. Endpoints

| Method | Path | Auth | Behaviour |
| --- | --- | --- | --- |
| POST | `/tournaments/join` | public | `200 TokenResponse` or `202 {email, expires_at}` |
| POST | `/tournaments/join-by-code` | player | `200 {ok, tournament_id}` or `202` |
| POST | `/join-links/{token}/account` | public | `200 TokenResponse` or `202` |
| POST | `/join-links/{token}/me` | player | `200 {tournament_id}` or `202` |
| POST | `/join-links/{token}/guests` | public | `400` when the event requires email |
| GET | `/tournaments/join-questions` | public | `{questions, email_required}` (shape change) |
| GET | `/join-links/{token}` | public | `+ email_required` |
| GET | `/auth/me` | player | `+ email` |
| POST | `/signup-confirmations/{token}` | public | `200 {access_token, token_type, user_id, tournament_id}` |
| GET | `/tournaments/{id}/pending-signups` | manager | `[{id, username, email, expires_at}]` |
| DELETE | `/tournaments/{id}/pending-signups/{pending_id}` | manager | `204` |
| GET | `/tournaments/{id}/mail-settings` | manager | `{host, port, username, password_set}` |
| PUT | `/tournaments/{id}/mail-settings` | manager | same, password write-only |
| PATCH | `/tournaments/{id}` | manager | `+ require_email`, `+ confirm_expiry_hours` |

Mail settings are manager-only on purpose: `GET /tournaments/{id}` is public and
must not leak the club's mailbox.

## 5. Flows

**Submit (any join path, event requires email, account not confirmed):**
1. Resolve the account without creating anything (`find_user_by_login_name`); if
   it exists, verify the password (`401 "Invalid password"` when wrong); if not,
   validate the new account fields exactly as `resolve_account` does (`422`).
2. Delete expired pending rows of this event.
3. Look up a pending row by `username_key`.
   - none → create one (`expires_at = now + confirm_expiry_hours`).
   - same password → replace email, names, answers, keep `expires_at`.
   - different password → `409` name taken.
4. Validate the answers against the current questions (`422` when a required one
   is blank); validate that `email` is present and looks like an address.
5. Send the confirmation mail. On SMTP failure: roll back, `502`.
6. Commit, answer `202 {email, expires_at}`.

**Confirm:** parse id, load row (unknown/unverifiable → `404 "Link ungültig"`),
expired → delete and `410 "Link ist abgelaufen"`, registration closed → delete
and `400 "Anmeldung ist geschlossen"`. Otherwise create the user (or reuse
`user_id`), set `email` + `email_confirmed_at`, add the player with the stored
answers, delete the pending row, commit, broadcast, send the completion mail
(logged only), answer `200` with a session.

**Resend:** the success screen's button repeats the submit request; D8/D9.

**Delete (admin):** delete the row, `204`. No mail.

**Sweep:** every 60 s, `DELETE FROM pending_signups WHERE expires_at < now()`.

## 6. Copy

Variables: `{{turnier}}` event name, `{{username}}`, `{{email}}`, `{{hours}}`
integer, `{{when}}` = `29.12.2026, 18:04`, `{{baseUrl}}` = `COBS_PUBLIC_BASE_URL`,
`{{id}}` = tournament id.

**Confirmation mail — subject:** `{{turnier}} - bis {{when}} bestätigen`

**Confirmation mail — body:**
```
Hallo {{username}},
du bist noch nicht ganz für das {{turnier}} angemeldet;
bitte bestätige deine Anmeldung hier:

        [ Anmeldung bestätigen ]
        (Link läuft am {{when}} ab)

Sobald du vollständig angemeldet bist bekommst du eine Bestätigungsmail.

- - - English - - -

Hi {{username}},
you are not quite registered for the {{turnier}}, yet;
please confirm your registration here:

        [ Confirm signup ]
        (link expires on {{when}})

Once you are fully signed up you will get a confirmation mail.
```

The HTML part carries the same text with the link as a button. Failures and
oddities: the recipient's client may show only the text part — the URL must
appear as text there too.

**Completion mail — subject:** `{{turnier}} - Anmeldung vollständig`

**Completion mail — body:**
```
Hallo {{username}},
deine Anmeldung zum {{turnier}} ist vollständig, schön, dass du dabei bist!!
Turnierseite: {{baseUrl}}/tournament/{{id}}
Dort kannst du zu gegebener Zeit (wir schreiben dir eine Mail) voten welche
Cubes du spielen möchtest, und dort wirst du auch beim Event
- Fotos von deinem Draft-Pool hochladen
- seatings, pairings, standings sehen
- Ergebnisse eintragen.

- - - English - - -

Hi {{username}},
your signup for {{turnier}} is complete, so cool to have you!!
tournament page: {{baseUrl}}/tournament/{{id}}
There you'll in due time (we'll let you know via mail) be able to vote which
cubes you want to play, and there you will also during the event
- upload draft pool photos
- see seatings, pairings, standings
- enter results.
```

Both mails are `multipart/alternative`: plain text as above, plus a minimal HTML
part where the button is a styled link. No images, no tracking pixels.

**Success screen (i18n, one language, follows the UI toggle):**
```
DE  join.pendingTitle       = "Mail bestätigen"
    join.pendingSent        = "Mail an {{email}} geschickt, bitte klicke den Bestätigungslink in dieser Mail innerhalb von {{hours}}h (bis {{when}}) um deine Anmeldung abzuschließen."
    join.pendingSpam        = "Nach 10min ist keine Mail angekommen? Schau mal im Spam."
    join.pendingWrongMail   = "Stimmt {{email}}? Wenn nicht, schick das Formular nochmal mit gleichem Namen und Passwort, das überschreibt alles, inkl. Mailadresse."
    join.pendingResendHint  = "Du willst einfach die gleiche Mail nochmal? Alles klar, die gleiche Mail, und los!"
    join.pendingResend      = "Bestätigungsmail erneut senden"

EN  join.pendingTitle       = "Confirm mail"
    join.pendingSent        = "Mail sent to {{email}}, please click the confirmation link in that mail within {{hours}}h (until {{when}}) to complete your signup."
    join.pendingSpam        = "No mail arrived after 10min? Check spam."
    join.pendingWrongMail   = "Is {{email}} correct? If not, submit the form again with the same name and password, this will overwrite everything incl. mail address."
    join.pendingResendHint  = "You just want the same mail again? Alright, same mail, here we go!"
    join.pendingResend      = "Send confirmation mail again"
```

**Error when the mail cannot be sent (`502`):** the server's `detail` is German
and carries no address, so the client can replace it with its own localised text:

```
DE  server detail: "Die Bestätigungsmail konnte nicht verschickt werden. Deine Anmeldung wurde nicht gespeichert."
    join.confirmMailFailed: "Die Bestätigungsmail konnte nicht verschickt werden. Deine Anmeldung wurde nicht gespeichert."
EN  join.confirmMailFailed: "The confirmation mail could not be sent. Your signup was not saved."
```

The join screens map `ApiError.status === 502` to `join.confirmMailFailed`
instead of showing `detail`, which keeps the rule from D21 intact: app screens
follow the UI language toggle, and no public response has to carry the
organizer's address.

**Email field label and hint (both UI languages):**
```
DE  label "Mailadresse", hint "Darüber erreichst du die Turnierleitung. Änderungen hier brauchen eine neue Bestätigung."
EN  label "Mail address", hint "The organizers reach you with this. Changing it needs a new confirmation."
```

**Confirmation page (`/confirm/:token`) copy:**
```
DE  title "Anmeldung bestätigen", button "Jetzt bestätigen", done "Du bist angemeldet!", invalid "Dieser Link ist ungültig oder abgelaufen.", replaced "Dieser Link wurde ersetzt. Nimm die neueste Mail.", closed "Die Anmeldung ist geschlossen."
EN  title "Confirm signup", button "Confirm now", done "You are registered!", invalid "This link is invalid or has expired.", replaced "This link was replaced. Use the most recent mail.", closed "Registration is closed."
```

**Admin copy (new i18n keys, DE/EN):**
```
adminTournament.pendingSignups      "Wartet auf Bestätigung" / "Awaiting confirmation"
adminTournament.pendingUsername     "Name" / "Name"
adminTournament.pendingEmail        "Mailadresse" / "Mail address"
adminTournament.pendingExpires      "Läuft ab" / "Expires"
adminTournament.pendingEmpty        "Niemand wartet gerade." / "Nobody is waiting right now."
adminTournament.pendingDelete       "Löschen" / "Delete"
adminTournament.pendingDeleteTitle  "Anmeldung verwerfen?" / "Discard signup?"
adminTournament.pendingDeleteText   "Die Person verliert ihren Platz und den Namen; es wird keine Mail verschickt." / "The person loses the seat and the name; no mail is sent."
adminTournament.mailTitle           "E-Mail-Bestätigung" / "Email confirmation"
adminTournament.mailRequire         "Mailadresse beim Beitritt verlangen" / "Require a mail address when joining"
adminTournament.mailRequireHint     "Braucht ein eingerichtetes Mailkonto." / "Needs a configured mail account."
adminTournament.mailExpiryHours     "Bestätigungslink gültig (Stunden)" / "Confirmation link valid (hours)"
adminTournament.mailHost            "SMTP-Server" / "SMTP host"
adminTournament.mailPort            "Port" / "Port"
adminTournament.mailUser            "Benutzername" / "Username"
adminTournament.mailPassword        "Passwort" / "Password"
adminTournament.mailPasswordSet     "Passwort gesetzt; leer lassen zum Beibehalten." / "Password set; leave empty to keep it."
adminTournament.mailSaved           "Mailkonto gespeichert." / "Mail account saved."
adminTournament.mailSaveFailed      "Mailkonto konnte nicht gespeichert werden." / "Mail account could not be saved."
```

## 7. Failcases (copy verbatim into `failcases.md`)

Only these six; the happy path is what gets built.

1. **Refreshed success screen loses the resend button.**
   Case: After a reload the staging screen is gone; to get the mail again the player must retype username, password and answers into the join form. Likelihood: Medium. Phones reload tabs, and people navigate away to check their inbox. Complexity: Small. A resend token in the URL would survive reloads, but it is a second secret and a second screen path.
2. **Confirm after registration closed.**
   Case: A draft was generated or the status left SETUP/VOTING while a signup waited. Clicking the link cannot create a player; it answers "Anmeldung ist geschlossen" and the staging row disappears. Likelihood: Low. It needs an organizer to start the draft within the confirmation window. Complexity: Small. Holding the row and mailing the organizer would need a decision nobody has made.
3. **Mail flood without a cooldown.**
   Case: Holding the resend button sends many identical mails. The server does not care, but the provider may rate-limit the account and later legitimate mails score worse. Likelihood: Low. It needs a determined and impatient person. Complexity: Small. A 60-second guard with a 429 is a short addition.
4. **One address on two accounts.**
   Case: Nothing forbids two accounts from confirming the same address, so both can be confirmed by the same person. Nothing compares addresses today, so no current feature misbehaves. Likelihood: Low. It needs one person running two accounts with the same mailbox. Complexity: Medium. Unique checks leak account existence and need a decision for the second account.
5. **The sweep deletes a row mid-click.**
   Case: The 60-second loop can delete a row between page load and button press, so the player sees the expired message although they clicked in time. Likelihood: Very low. It needs the deadline and the click in the same minute. Complexity: Trivial. A grace period would only move the boundary.
6. **The completion mail is not delivered.**
   Case: The player is registered and sees the success page, but the "you are in" mail never arrives because SMTP failed at that moment. Only the log records it. Likelihood: Low. Mail servers fail rarely and briefly. Complexity: Medium. A retry queue is more moving parts than a second mail is worth.

## 8. What this design explicitly does not do

- No waiting list, no capacity checks, no payment tracking (separate concept).
- No resend or edit in the admin pending tab; only delete.
- No test-mail button: the organizer signs up like everyone else, and a broken
  account surfaces as `502` on that first submit (D18) and is retryable at once
  (D8).
- No event date or location in the mails: `Tournament` stores neither.
- No mail on expiry, no bounce handling, no unsubscribe link.
- No merging of an unconfirmed pending row into an account that appears later.
