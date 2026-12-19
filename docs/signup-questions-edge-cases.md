# Signup questions – possible failure cases

Collected while building the optional signup questions. Each entry describes the case
in plain words, how likely it is and how much work it would take to catch it. The happy
path (questions set before the first signup, all fields filled in) is implemented;
everything here is deliberately not.

## 1. Changing questions after players have joined

On save the server replaces the complete question list: old questions are deleted, new ones created. Answers already stored hang on the old questions and vanish with them, without a warning to the tournament manager and without a way to restore the lost answers.

**Likelihood:** High. Tournament managers often reword questions only after the first signups, and the new feature invites adjusting the list again once the first wave is in and they notice which details are really missing.

**Effort:** Medium. Saving would have to update existing questions by their ID instead of deleting and recreating them, and delete only genuinely removed ones; the form would send the IDs, the server reattach the answers, the interface know new from existing questions.

## 2. Adding questions after someone has already joined

Anyone who joined before the questions were added has no answer. The invariant holds only when a player is created, not retroactively, so these players stay in the tournament without answers and are unaffected by the new questions, although the tournament manager might expect otherwise.

**Likelihood:** High. Especially in the setup phase questions are often added once the first names are on the participant list and the tournament manager notices which information is actually missing for preparation and should be asked.

**Effort:** High. It would need a catch-up dialog for affected players, a server check when the tournament starts, a place in the admin area that makes open answers visible, and a rule for players who refuse the catch-up or can no longer be reached.

## 3. Invisible characters count as an answer

The server trims whitespace, so a blank or space-only answer to a required question is rejected. Invisible Unicode characters such as a zero-width space survive trimming, however, and still count as a real answer that nobody notices.

**Likelihood:** Medium. Players rarely paste invisible characters on purpose, but text copied from web pages or chat messages sometimes carries them along, especially in detailed free-text answers where nobody checks the stored value afterwards.

**Effort:** Small. The input schema could strip a small set of invisible characters before the emptiness check and reject what remains empty; no database change is needed and the existing error message would be reused.

## 4. Answer for a foreign or unknown question

The server stores only answers to questions of its own tournament, but silently ignores submitted IDs of other tournaments or already deleted questions. A manipulated client can therefore send useless entries without receiving an error, and nobody sees that something was not assigned.

**Likelihood:** Low. Only relevant for manipulated requests or for a very old browser tab whose question IDs no longer match the tournament's current list after a change and which silently run into nothing on submit.

**Effort:** Small. Writing would have to check that every submitted ID belongs to the current question list and otherwise reject with a clear error; the unique index already prevents duplicate entries per question and player and covers part of the case.

## 5. Duplicate answer to the same question

If the same question ID appears twice in the request, the last answer silently wins. There is no error and no warning; a client with duplicate fields does not notice that one answer was discarded, and the manager sees only one of the two versions.

**Likelihood:** Very low. The form sends every question exactly once; duplicates only arise from broken clients or hand-built requests that write the same ID several times into the list, for example while testing or in a call assembled afterwards.

**Effort:** Small. Reading would have to look for duplicates and answer with a validation error; on top of that the unique index already protects the database from duplicate rows for the same question and player, so at most the error message is missing.

## 6. Old frontend build sends no answers

A cached old frontend sends no answer field on join. As soon as the tournament has questions, the server replies with error 422, and the user sees the already translated message that all signup questions must be answered, without the fields ever being shown.

**Likelihood:** Medium right after a deploy. An old browser tab often stays open for days and is only used at the next join, when the new bundle has not been loaded yet and the user therefore never gets to see the new fields.

**Effort:** Small. The message is already translated; alternatively cache busting on deploy would stop old bundles from being loaded at all, so nobody meets the old interface, which knows nothing about the questions and therefore has to fail.

## 7. Questions changed during signup

Someone opens the join form, the tournament manager saves new questions, then the form is submitted. The IDs in the form no longer match the current list, the server rejects the join with error 422, and the player has to start the signup again.

**Likelihood:** Low. It requires a simultaneous change exactly between loading and submitting the form, so two people interacting within a few minutes, which is rather rare for a typical signup on a phone.

**Effort:** Medium. Reloading the questions before submitting or a friendly message saying the questions were changed and the form should be reloaded would be needed, plus new state in the form and a way to keep the answers already typed.

## 8. Two simultaneous signups and a question update

Saving deletes questions while a join inserts answers to exactly those questions. Under PostgreSQL this can end in a foreign key error; SQLite does not enforce foreign keys here anyway, so the error appears only in production, and then as an unhandled server error.

**Likelihood:** Very low. It needs exactly simultaneous actions by tournament manager and player in the same second, which practically never happens in normal use with phone and laptop, and stays even less likely because the transaction is short.

**Effort:** Medium. Locking the questions on read (`SELECT ... FOR UPDATE`) or updating in place instead of deleting clearly reduces the risk, but costs extra queries, a longer transaction and care on rollback so the lock does not stick.

## 9. SQLite does not enforce the cascade

In tests and local development SQLite is active, where foreign keys are not checked by default. On deleting questions the answers remain as orphans, invisible only through the join in the query but still taking up space in the database and disturbing counts.

**Likelihood:** Medium locally, zero in production, because PostgreSQL checks the cascade and deletes the rows along with the questions. Noticeable only when looking directly into the database or when someone counts answers without matching questions and wonders about the number.

**Effort:** Small. `PRAGMA foreign_keys=ON` when opening the connection or explicitly deleting the answers in code would close the gap without changing production and without extra tables or queries; both are a small, easily tested addition in one place of the database setup.

## 10. Answers missing from the export

The ZIP export and the PDFs still contain only names, points and photos. Whoever needs answers to prepare a tournament has to look them up one by one in the admin area and copy them by hand, which is tedious and error-prone with many players.

**Likelihood:** Medium. Tournament managers sooner or later expect everything tournament-related to be in the export, especially when they want to pass the data to a co-organizer or to the venue and need a single file for that.

**Effort:** Medium. Extending the export with a CSV or a PDF per question, including handling missing answers and a fixed column order matching the question list; on top comes the question whether all answers belong in one file or in a separate table per question.

## 11. Unlimited questions and arbitrarily long answers

There is no upper limit on the number of questions and no length limit on answers. A tournament manager can accidentally create 50 questions, a player can submit a very long text that blows up the display and makes the admin overview unusable.

**Likelihood:** Low. The interface makes it inconvenient to create many questions, but nothing prevents it, and a single long copy-paste is enough for an unreadable answer that appears only as a wall of text in the popover view.

**Effort:** Small. An upper limit in the schema for questions, say ten, and a maximum length for answers, plus a visible hint in the form and a matching error message, would be enough without touching the existing data.

## 12. Answers shown only to tournament managers

Sysadmin, team and area management see answers in the admin area; players never see their own answers anywhere. Whoever made a typo cannot correct it themselves and has to ask the tournament manager instead of fixing the answer on their own.

**Likelihood:** Medium. Typos happen, and players then ask the tournament manager for a correction, which creates extra work and delay during a running tournament, especially shortly before the first draft when everyone arrives at once.

**Effort:** Medium. A separate view for one's own answers with an edit endpoint would be needed; the invariant would stay intact because the answers are complete before joining and editing would only replace the text, not the link to the question.

## 13. Test data bypasses the invariant

The route for test tournaments creates players directly through the ORM, without the shared signup path. If such a tournament had questions, players without answers would arise, and the invariant would be violated in the database without any check noticing or reporting an error.

**Likelihood:** Very low. Test tournaments are created fresh, without questions; only manually adding questions to a test tournament would trigger the case, and such tournaments are fleeting anyway and get discarded or rebuilt after testing.

**Effort:** Small. In the test data generator either allow no questions or write placeholder answers along; both are a small addition in a single place that affects nobody in normal operation and is easy to test.

## 14. Guests and accounts share the same check

Guest signup, account signup, one-click join and join code all run through the same function. A new signup path that does not use it bypasses the invariant unnoticed and shows up when someone is in the tournament without answers and the manager needs the data.

**Likelihood:** Low. Only affects future code changes, not today's operation; a new path is rarely created and is usually derived from the existing code, so the shared function almost always stays in play.

**Effort:** Small. A comment on the function and a test that asks new routes creating players to use the shared path would be enough; both cost only a few lines and prevent the silent bypass.

## 15. Questions are public through the join code

Anyone who knows a join code or join link sees the questions without signing up. That is intentional, because otherwise nobody could answer, but it can reveal what the tournament asks for, such as allergies or experience level, and thus allow conclusions about the participants.

**Likelihood:** Medium. Join codes are shared, and fetching them is a simple GET without a token; anyone with the code can read the questions, even without joining, and the code quickly ends up in chat groups or on a screenshot.

**Effort:** Small. Showing questions only after a successful signup or limiting the fetch to the join link; both cost convenience at signup and make joining more cumbersome, because nobody knows the questions before filling them in.

## 16. Only one language filled in

Nothing prevents a question from having text in only one of the two languages. The interface falls back to the other language, so the label still appears; if both fields are empty, the question renders with a blank label that nobody can identify.

**Likelihood:** Medium. Questions are often written in a hurry, and filling in the second language is easy to forget, especially when the manager only works in one language and treats the other field as optional.

**Effort:** Small. Requiring at least one of the two fields and rejecting a question where both are empty would be enough, plus a fallback that is deliberate and a hint in the form that one language suffices.

## 17. English option label edited after signups

For checkbox questions the answer is stored as the canonical English option label. If the manager edits that label later, answers already stored point at the old text and match no current option; the admin view then shows a choice that is no longer offered.

**Likelihood:** Medium. Rewording an option feels harmless, and managers tidy lists after the first signups without realizing that stored answers still carry the old wording and no longer match any current option in the list.

**Effort:** Medium. Storing an option ID instead of its label would survive rewording, but existing answers would need migrating, and the admin view would have to resolve the ID and cope with options that were deleted meanwhile.

## 18. Comma inside an option label

Checkbox answers are stored as one string, joined with a comma and a space. If an option label itself contains a comma, the text can no longer be split back reliably, so neither the admin view nor a later export can tell the choices apart.

**Likelihood:** Medium. Commas are common in real option labels, for example "Beginner, casual" or "Commander, two colors", and nobody thinks about the storage format while typing a friendly, detailed label into the admin form.

**Effort:** Medium. A repeated field or a JSON array per answer would remove the ambiguity and needs a schema change plus a migration for existing rows; rejecting commas in labels would be cheaper but limits what managers can write.

## 19. Option deleted while players had selected it

Saving replaces the option list, so an option can disappear while players had it selected. Their stored answer then points at a label that no longer exists; the admin view shows text nobody can map to the question, and no warning is given.

**Likelihood:** Medium. Managers shorten and reorder option lists after the first signups, often removing an option that seemed unnecessary, without knowing who had already picked it and without any hint that answers exist.

**Effort:** Medium. Deleting an option would have to check for answers that use it and warn the manager, or options would have to be retired instead of removed, kept in the data with a flag and hidden only in the signup form.

## 20. Question kind switched after answers exist

The manager can change a question's kind after answers exist. A free text answer then sits on a checkbox question, or option labels sit on a text question; nothing converts or rejects the stored values and the admin view renders them in the wrong shape.

**Likelihood:** Low. Switching the kind is a deliberate click and rarely done once a tournament is live, but nothing warns the manager, and a trial click while setting up questions can hit players who joined in between.

**Effort:** Medium. Changing the kind would have to be blocked once answers exist, or the answers converted with a clear warning; both need a server check, a message in the form and a decision about what happens to values that no longer fit.

## 21. E-mail validated in the browser only

The e-mail field is checked only in the browser. The server stores any string it receives, so a typo or a missing part passes through with no complaint, and the address on file cannot be used to reach the player later.

**Likelihood:** Medium. Typos in e-mail addresses are common on phones, and a client that skips the field or sends a modified request never triggers the browser check at all, so bad values reach the database unnoticed.

**Effort:** Small. The same validation, or at least a basic format check and trimming, would have to run on the server when the answer is stored; the existing error message could carry the new case.

## 22. Required checkbox question with no options

A question can be saved as a required checkbox with no options at all. Players have nothing to tick, so they cannot answer, and the server rejects every join; signup is blocked for everyone until the manager fixes the list.

**Likelihood:** Low. It takes a manager who adds a checkbox question, marks it required and then deletes or never fills in the options at all, which the form allows but does not suggest.

**Effort:** Small. The form and the server should reject a required checkbox question without options and say why; a check on save and a validation rule would be enough, and no stored data would have to change.

## 23. Only German edited, English left stale

When a question is edited, only one language may be updated. The English text then stays at the old wording while the German one moves on, so English-speaking players answer a differently worded question than German-speaking ones, and comparison in the admin view is confusing.

**Likelihood:** Medium. Managers naturally edit the language they and most players use, and nothing compares the two texts or marks the translation as outdated, so the drift is only noticed when an English-speaking player asks about it.

**Effort:** Small. A flag or timestamp per language and a hint in the form when the other text is older would make the drift visible; blocking edits without both languages would be simpler but slows the manager down.

## 24. Admin answers always show the canonical English option text

Answers to checkbox questions are displayed using the canonical English option text, regardless of the manager's language. In a German interface the list therefore mixes German headings with English labels, and everyone has to map the English choice back to the German option they saw.

**Likelihood:** Medium. Any manager working in German meets this as soon as a checkbox question is answered, so it is visible rather than hidden, and it will be reported as a bug even though it follows from storing one canonical text.

**Effort:** Medium. Translating the label at display time would need the option's text in both languages, kept with the stored answer or looked up by ID, plus a fallback when the option was deleted and the text is gone.

## 25. Required switched on later

A question marked required applies only to signups after the change. Players who joined earlier never answered it, and nothing asks them afterwards or blocks the tournament because answers are missing; the manager assumes the data is complete when it is not.

**Likelihood:** High. Making a question required is the natural reaction after noticing that players skip it, and many of them joined before that change, so the gap arises almost every time someone tightens a question.

**Effort:** High. It needs a view of players with missing answers, a way to ask them afterwards, and a rule for whether the tournament may start without their answers, plus decisions about reminders and players who cannot be reached.

## 26. Old clients unaware of `kind` and `required`

A cached frontend that does not know about `kind` and `required` still sends answers as free text. For a required checkbox question it sends no selected values at all, so the server answers with 422 and the player cannot join, without seeing why.

**Likelihood:** Medium right after a deploy. An old tab or an app build stays in use for days, and the player only meets the problem at the join form, where the new checkbox fields are missing entirely and the old text field is gone or different.

**Effort:** Small. The 422 already exists, but the message only says that answers are missing; a clearer text naming the question and the expected answer kind, or cache busting on deploy, would resolve it.

## 27. E-mail collected but never used

The e-mail question only stores a string. Nothing sends mail, no export includes the addresses and there is no list to copy from, so reaching players means opening each player in the admin area and copying the address by hand.

**Likelihood:** High. Collecting an address creates the expectation that the manager can use it, and the first announcement to all players immediately shows that there is no way to send it from here.

**Effort:** High. Mail sending needs a provider, templates, retries and a decision about who may send to whom; a plain export would be far cheaper and would cover the common case of pasting addresses into an existing mailing tool.
