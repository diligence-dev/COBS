import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import i18n from "../i18n";
import de from "../i18n/de.json";
import en from "../i18n/en.json";
import { describeError, describeFailure, translateServerMessage } from "./errors";

const t = i18n.t.bind(i18n);

describe("describeError", () => {
  it.each([[502], [503], [504]])("says the server is unavailable for %i without a server text", (status) => {
    expect(describeError(new ApiError(status, null), t)).toBe(de.errors.serverUnavailable);
  });

  it("says the file is too large for 413 without a server text", () => {
    expect(describeError(new ApiError(413, null), t)).toBe(de.errors.tooLarge);
  });

  it("names the status for any other response without a server text", () => {
    const text = describeError(new ApiError(418, null), t);
    expect(text).toContain("418");
    expect(text).not.toContain("HTTP 418");
    expect(text).toBe(i18n.t("errors.requestFailed", { status: 418 }));
  });

  it("says there is no connection for a TypeError", () => {
    expect(describeError(new TypeError("Failed to fetch"), t)).toBe(de.errors.noConnection);
  });

  it("says the server did not answer in time for an abort", () => {
    expect(describeError(new DOMException("aborted", "AbortError"), t)).toBe(de.errors.timeout);
  });

  it("keeps the text of any other error", () => {
    expect(describeError(new Error("Gateway Timeout"), t)).toBe("Gateway Timeout");
  });

  it.each([[null], ["boom"], [new Error("")], [{}]])("falls back to a general text for %o", (err) => {
    expect(describeError(err, t)).toBe(de.errors.unknown);
  });

  it("translates a known server message", () => {
    expect(describeError(new ApiError(401, "Invalid credentials"), t))
      .toBe(de.errors.server.invalidCredentials);
  });

  it("translates 'Draft not found'", () => {
    expect(describeError(new ApiError(404, "Draft not found"), t)).toBe("Draft nicht gefunden");
  });

  it("translates a validation message and its field name", () => {
    expect(describeError(new ApiError(422, "password: String should have at least 8 characters"), t))
      .toBe("Passwort: mindestens 8 Zeichen");
  });

  it("translates each part of a combined validation message", () => {
    const detail = "username: String should have at least 1 character; name: String should have at most 200 characters";
    expect(describeError(new ApiError(422, detail), t))
      .toBe("Username: mindestens 1 Zeichen; Name: höchstens 200 Zeichen");
  });

  it("translates the non-zero adjust rule", async () => {
    const err = new ApiError(422, "minutes: darf nicht 0 sein");
    expect(describeError(err, t)).toBe("Minuten: darf nicht 0 sein");
    await i18n.changeLanguage("en");
    expect(describeError(err, t)).toBe("Minutes: must not be 0");
  });

  it("translates finite-number and unknown-field rules", () => {
    expect(describeError(new ApiError(422, "score_want: Input should be a finite number"), t))
      .toBe("score_want: muss eine endliche Zahl sein");
    expect(describeError(new ApiError(422, "foo: Extra inputs are not permitted"), t))
      .toBe("foo: unbekanntes Feld");
  });

  it("translates the timer messages", () => {
    expect(describeError(new ApiError(400, "Kein Timer gesetzt"), t)).toBe(de.errors.server.noTimer);
    expect(describeError(new ApiError(400, "Timer ist schon pausiert"), t)).toBe(de.errors.server.timerAlreadyPaused);
    expect(describeError(new ApiError(400, "Timer ist nicht pausiert"), t)).toBe(de.errors.server.timerNotPaused);
  });

  it("translates the bye message", () => {
    expect(describeError(new ApiError(400, "Ein Bye hat kein Ergebnis"), t)).toBe(de.errors.server.byeHasNoResult);
  });

  it("translates the reset messages", async () => {
    const describe409 = (detail: string) => describeError(new ApiError(409, detail), t);
    expect(describe409("Runde 3 hat schon 2 gemeldete Ergebnisse. Zurücksetzen bitte bestätigen."))
      .toBe("In Runde 3 sind inzwischen 2 Ergebnisse gemeldet. Prüfe die Zahlen und bestätige erneut.");
    expect(describe409("Draft hat schon 1 gemeldete Ergebnisse. Zurücksetzen bitte bestätigen."))
      .toBe("In diesem Draft ist inzwischen 1 Ergebnis gemeldet. Prüfe die Zahlen und bestätige erneut.");
    expect(describe409("Draft hat 4 Fotos und kann nicht zurückgesetzt werden"))
      .toBe("Dieser Draft hat inzwischen 4 Fotos und kann nicht zurückgesetzt werden.");
    expect(describe409("Es gibt schon einen späteren Draft")).toBe(de.errors.server.laterDraftExists);
    expect(describe409("Nur der letzte Draft kann zurückgesetzt werden")).toBe(de.errors.server.onlyLastDraft);
    expect(describe409("Pod hat noch keine Runde")).toBe(de.errors.server.podHasNoRound);
    await i18n.changeLanguage("en");
    expect(describe409("Runde 3 hat schon 2 gemeldete Ergebnisse. Zurücksetzen bitte bestätigen."))
      .toBe("Meanwhile 2 results have been reported in round 3. Check the numbers and confirm again.");
  });

  it("keeps an unknown server message as it is", () => {
    expect(describeError(new ApiError(400, "Something new; and odd: here"), t))
      .toBe("Something new; and odd: here");
  });

  it("keeps an unknown field name", () => {
    expect(describeError(new ApiError(422, "avoid_penalty_formula: Field required"), t))
      .toBe("avoid_penalty_formula: fehlt");
  });

  it("follows the selected language", async () => {
    const err = new ApiError(422, "password: String should have at least 8 characters");
    await i18n.changeLanguage("en");
    expect(describeError(err, t)).toBe("Password: at least 8 characters");
    expect(describeError(new ApiError(401, "Invalid credentials"), t)).toBe(en.errors.server.invalidCredentials);
    expect(describeError(new ApiError(502, null), t)).toBe(en.errors.serverUnavailable);
  });

  it.each([
    ["Link ungültig", "invalidJoinLink"],
    ["Anmeldung ist geschlossen", "registrationClosed"],
    ["Gäste nur in Casual-Turnieren", "guestsOnlyCasual"],
    ["Name ist in diesem Turnier schon vergeben", "nameTakenInTournament"],
    ["Name gehört zu einem Account. Bitte mit Passwort beitreten.", "nameIsAccount"],
    ["Gast nicht gefunden", "guestNotFound"],
    ["Gäste haben nur Zugriff auf ihr Turnier", "guestOutsideTournament"],
    ["Casual-Turnier hat schon einen Cube", "casualHasCube"],
    ["Casual-Turnier hat kein Voting", "casualNoVoting"],
    ["Casual-Turnier ohne Fotos", "casualNoPhotos"],
    ["Zu viele Spieler für einen Cube (höchstens 11)", "casualTooManyPlayers"],
  ] as const)("translates the casual and guest message %s", async (detail, key) => {
    expect(describeError(new ApiError(400, detail), t)).toBe(de.errors.server[key]);
    await i18n.changeLanguage("en");
    expect(describeError(new ApiError(400, detail), t)).toBe(en.errors.server[key]);
    expect(en.errors.server[key]).not.toBe(de.errors.server[key]);
  });

  it("translates the new permission messages", async () => {
    expect(describeError(new ApiError(403, "Kein Zugriff auf dieses Turnier"), t))
      .toBe(de.errors.server.noTournamentAccess);
    expect(describeError(new ApiError(409, "Es muss mindestens einen Sysadmin geben"), t))
      .toBe(de.errors.server.lastSysadmin);
    await i18n.changeLanguage("en");
    expect(describeError(new ApiError(403, "Kein Zugriff auf dieses Turnier"), t))
      .toBe(en.errors.server.noTournamentAccess);
  });

  it.each([
    ["Nur für Sysadmins", "sysadminOnly"],
    ["Kein Zugriff auf die Verwaltung", "noStaffAccess"],
    ["Nur für TOs und Bereichsleitungen", "organizerOnly"],
    ["Kein Zugriff auf dieses Turnier", "noTournamentAccess"],
    ["Kein Zugriff auf diesen Bereich", "noAreaAccess"],
    ["Kein Recht, diesen Cube zu bearbeiten", "noCubeAccess"],
    ["Nur Sysadmins verschieben Turniere", "moveSysadminOnly"],
    ["Kein Recht in diesem Bereich", "noRightInArea"],
    ["Nur TOs und Bereichsleitungen ändern den Besitzer", "ownerChangeOrganizerOnly"],
    ["Nur Sysadmins ernennen Bereichsleitungen", "leadSysadminOnly"],
    ["Bereich nicht gefunden", "areaNotFound"],
    ["Nicht im Team", "notInTeam"],
    ["Keine Rolle in diesem Bereich", "noRoleInArea"],
    ["User not found", "userNotFound"],
    ["Bereich gibt es schon", "areaExists"],
    ["Standard-Bereich kann nicht gelöscht werden", "defaultAreaUndeletable"],
    ["Bereich hat noch Turniere", "areaHasTournaments"],
    ["Team braucht mindestens eine Person", "teamNeedsMember"],
    ["Es muss mindestens einen Sysadmin geben", "lastSysadmin"],
    ["Gäste können keine Rolle bekommen", "guestNoRole"],
    ["Gäste können keine Cubes besitzen", "guestNoCube"],
  ] as const)("translates the role and area message %s", async (detail, key) => {
    expect(describeError(new ApiError(403, detail), t)).toBe(de.errors.server[key]);
    await i18n.changeLanguage("en");
    expect(describeError(new ApiError(403, detail), t)).toBe(en.errors.server[key]);
    expect(en.errors.server[key]).not.toBe(de.errors.server[key]);
  });

  it("translates the area choice and the missing names with field labels", async () => {
    expect(describeError(new ApiError(422, "area_id: Bitte einen Bereich wählen"), t))
      .toBe(`${de.errors.fields.area}: ${de.errors.validation.chooseArea}`);
    expect(describeError(new ApiError(422, "first_name: Field required; last_name: Field required"), t))
      .toBe(`${de.errors.fields.firstName}: fehlt; ${de.errors.fields.lastName}: fehlt`);
    await i18n.changeLanguage("en");
    expect(describeError(new ApiError(422, "area_id: Bitte einen Bereich wählen"), t))
      .toBe(`${en.errors.fields.area}: ${en.errors.validation.chooseArea}`);
    expect(describeError(new ApiError(422, "last_name: String should have at most 100 characters"), t))
      .toBe(`${en.errors.fields.lastName}: at most 100 characters`);
  });

  it("translates the casual cube rule with the field label", async () => {
    const err = new ApiError(422, "cube_ids: Casual-Turnier braucht genau einen Cube");
    expect(describeError(err, t)).toBe(`${de.errors.fields.cubes}: ${de.errors.validation.casualOneCube}`);
    await i18n.changeLanguage("en");
    expect(describeError(err, t)).toBe(`${en.errors.fields.cubes}: ${en.errors.validation.casualOneCube}`);
  });

  it("translates the completion mail messages", async () => {
    expect(describeError(new ApiError(502, "Die Mail konnte nicht verschickt werden."), t))
      .toBe(de.errors.server.mailFailed);
    expect(describeError(new ApiError(400, "Bestätigungsmail nicht verfügbar"), t))
      .toBe(de.errors.server.completionUnavailable);
    await i18n.changeLanguage("en");
    expect(describeError(new ApiError(502, "Die Mail konnte nicht verschickt werden."), t))
      .toBe(en.errors.server.mailFailed);
    expect(describeError(new ApiError(400, "Bestätigungsmail nicht verfügbar"), t))
      .toBe(en.errors.server.completionUnavailable);
  });

  it("still translates the five admin messages", () => {
    expect(translateServerMessage("Missing POOL/DECK photos for 3 player(s). Use skip_photo_check to override.", t))
      .toBe(i18n.t("translateError.missingPoolDeck", { count: 3 }));
    expect(translateServerMessage("Missing RETURNED photos for 2 player(s) from previous draft. Use skip_photo_check to override.", t))
      .toBe(i18n.t("translateError.missingReturned", { count: 2 }));
    expect(translateServerMessage("Unreported matches from previous round in this pod", t))
      .toBe(de.translateError.unreportedMatch);
    expect(translateServerMessage("Unreported matches from previous round", t))
      .toBe(de.translateError.unreportedMatch);
    expect(translateServerMessage("Unresolved match conflicts exist in this pod", t))
      .toBe(de.translateError.unresolvedConflict);
    expect(translateServerMessage("Unresolved match conflicts exist", t))
      .toBe(de.translateError.unresolvedConflict);
    expect(translateServerMessage("Max 3 swiss rounds per pod", t)).toBe(de.translateError.maxSwissRounds);
    expect(translateServerMessage("Max 3 swiss rounds per draft", t)).toBe(de.translateError.maxSwissRounds);
  });
});

describe("translateServerMessage", () => {
  it.each([
    ["String should have at least 1 character", "mindestens 1 Zeichen"],
    ["String should have at most 50 characters", "höchstens 50 Zeichen"],
    ["Input should be greater than or equal to 1", "mindestens 1"],
    ["Input should be less than or equal to 600", "höchstens 600"],
    ["Input should be greater than or equal to 0.5", "mindestens 0.5"],
    ["Field required", "fehlt"],
  ])("translates the validation text %s", (text, german) => {
    expect(translateServerMessage(`max_rounds: ${text}`, t)).toBe(`Rundenzahl: ${german}`);
  });

  it.each([
    ["new_password", "Passwort"],
    ["current_password", "Aktuelles Passwort"],
    ["minutes", "Minuten"],
    ["max_players", "Max. Spieler"],
  ])("names the field %s as the form does", (field, label) => {
    expect(translateServerMessage(`${field}: Field required`, t)).toBe(`${label}: fehlt`);
  });

  it("keeps German texts from the server in German and translates them to English", async () => {
    expect(translateServerMessage("password: mindestens 8 Zeichen", t)).toBe("Passwort: mindestens 8 Zeichen");
    expect(translateServerMessage("username: 1 bis 50 Zeichen", t)).toBe("Username: 1 bis 50 Zeichen");
    expect(translateServerMessage("Aktuelles Passwort ist falsch", t)).toBe("Aktuelles Passwort ist falsch");
    await i18n.changeLanguage("en");
    expect(translateServerMessage("password: mindestens 8 Zeichen", t)).toBe("Password: at least 8 characters");
    expect(translateServerMessage("username: 1 bis 50 Zeichen", t)).toBe("Username: 1 to 50 characters");
    expect(translateServerMessage("Ergebnis 2-2 ist nicht möglich", t)).toBe(en.errors.server.resultTwoTwo);
  });

  it("uses one character in English for a limit of 1", async () => {
    await i18n.changeLanguage("en");
    expect(translateServerMessage("name: String should have at least 1 character", t))
      .toBe("Name: at least 1 character");
  });

  it("keeps the reason of a failed CubeCobra fetch", () => {
    expect(translateServerMessage("CubeCobra fetch failed: 404 Not Found", t))
      .toBe(i18n.t("errors.server.cubecobraFetchFailed", { reason: "404 Not Found" }));
  });
});

describe("describeFailure", () => {
  it("shows a server text as it is (translated)", () => {
    expect(describeFailure(new ApiError(404, "Photo not found"), "Foto konnte nicht gelöscht werden", t))
      .toBe(de.errors.server.photoNotFound);
  });

  it("names the action when the server sent no text", () => {
    expect(describeFailure(new ApiError(502, null), "Fotos konnten nicht geladen werden", t))
      .toBe(`Fotos konnten nicht geladen werden: ${de.errors.serverUnavailable}`);
    expect(describeFailure(new TypeError("Failed to fetch"), "Fotos konnten nicht geladen werden", t))
      .toBe(`Fotos konnten nicht geladen werden: ${de.errors.noConnection}`);
  });
});
