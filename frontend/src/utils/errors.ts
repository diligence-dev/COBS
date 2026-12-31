import type { TFunction } from "i18next";
import { ApiError } from "../api/client";

/** Statuses a proxy answers with when the server behind it is down or slow. */
const UNAVAILABLE_STATUSES = [502, 503, 504];

interface Rule {
  pattern: RegExp;
  key: string;
  /** Values for the translation, taken from the match or the whole message. */
  values?: (match: RegExpMatchArray, message: string) => Record<string, unknown>;
}

/** "Missing ... photos for 3 player(s)" → 3, as the admin page always read it. */
const playerCount = (_: RegExpMatchArray, message: string) =>
  ({ count: message.match(/(\d+) player/)?.[1] ?? "?" });

/**
 * Whole messages the server sends (see backend/cobs/routes/), checked in
 * order. Messages that only a programming error can cause (an invented id)
 * are not listed and are shown as they are.
 */
const SERVER_MESSAGES: Rule[] = [
  { pattern: /^Invalid credentials$/, key: "errors.server.invalidCredentials" },
  { pattern: /^Invalid password$/, key: "errors.server.invalidPassword" },
  { pattern: /^Username already taken$/, key: "errors.server.usernameTaken" },
  { pattern: /^(Invalid join code|Ungültiger Join-Code)$/, key: "errors.server.invalidJoinCode" },
  { pattern: /^(Tournament is finished|Turnier ist beendet)$/, key: "errors.server.tournamentFinished" },
  { pattern: /^Voting is not open$/, key: "errors.server.votingNotOpen" },
  { pattern: /^File too large( \(max 25MB\))?$/, key: "errors.tooLarge" },
  { pattern: /^Invalid image file$/, key: "errors.server.invalidImage" },
  { pattern: /^Not a participant( in this tournament)?$/, key: "errors.server.notParticipant" },
  { pattern: /^Match already finalized$/, key: "errors.server.matchFinalized" },
  { pattern: /^Not in this match$/, key: "errors.server.notInMatch" },
  { pattern: /^Photo not found$/, key: "errors.server.photoNotFound" },
  { pattern: /^Draft not found$/, key: "errors.server.draftNotFound" },
  { pattern: /^Aktuelles Passwort ist falsch$/, key: "errors.server.currentPasswordWrong" },
  { pattern: /^Ergebnis 2-2 ist nicht möglich$/, key: "errors.server.resultTwoTwo" },
  { pattern: /^Cube gehört nicht zu diesem Turnier$/, key: "errors.server.cubeNotInTournament" },
  { pattern: /^Bitte lade zuerst dein RETURNED Foto hoch bevor du das Ergebnis meldest\.$/, key: "errors.server.returnedPhotoFirst" },
  { pattern: /^max_rounds darf nicht kleiner sein als die Zahl bereits erzeugter Drafts$/, key: "errors.server.maxRoundsBelowDrafts" },
  { pattern: /^Konnte keine gültige Pod-Aufteilung finden\..*\(Solver-Status: (.*)\)$/s, key: "errors.server.noPodAssignment",
    values: (m) => ({ status: m[1] }) },
  { pattern: /^Tournament not in VOTING or DRAFTING status$/, key: "errors.server.draftWrongStatus" },
  { pattern: /^Max rounds reached$/, key: "errors.server.maxRoundsReached" },
  { pattern: /^Need at least 2 active players$/, key: "errors.server.needTwoPlayers" },
  { pattern: /^No cubes in tournament$/, key: "errors.server.noCubes" },
  { pattern: /^Match can no longer be edited — next round or draft already started$/, key: "errors.server.matchNotEditable" },
  { pattern: /^Cube with this CubeCobra ID already exists$/, key: "errors.server.cubecobraIdExists" },
  { pattern: /^Cube name '(.*)' already exists$/s, key: "errors.server.cubeNameExistsNamed", values: (m) => ({ name: m[1] }) },
  { pattern: /^Cube name already exists$/, key: "errors.server.cubeNameExists" },
  { pattern: /^CubeCobra fetch failed: (.*)$/s, key: "errors.server.cubecobraFetchFailed", values: (m) => ({ reason: m[1] }) },
  { pattern: /^Cube already in tournament$/, key: "errors.server.cubeAlreadyInTournament" },
  { pattern: /^Kein Timer gesetzt$/, key: "errors.server.noTimer" },
  { pattern: /^Timer ist schon pausiert$/, key: "errors.server.timerAlreadyPaused" },
  { pattern: /^Timer ist nicht pausiert$/, key: "errors.server.timerNotPaused" },
  { pattern: /^Ein Bye hat kein Ergebnis$/, key: "errors.server.byeHasNoResult" },
  { pattern: /^Runde (\d+) hat schon (\d+) gemeldete Ergebnisse\. Zurücksetzen bitte bestätigen\.$/, key: "errors.server.roundHasResults",
    values: (m) => ({ round: m[1], count: Number(m[2]) }) },
  { pattern: /^Draft hat schon (\d+) gemeldete Ergebnisse\. Zurücksetzen bitte bestätigen\.$/, key: "errors.server.draftHasResults",
    values: (m) => ({ count: Number(m[1]) }) },
  { pattern: /^Draft hat (\d+) Fotos und kann nicht zurückgesetzt werden$/, key: "errors.server.draftHasPhotos",
    values: (m) => ({ count: Number(m[1]) }) },
  { pattern: /^Es gibt schon einen späteren Draft$/, key: "errors.server.laterDraftExists" },
  { pattern: /^Nur der letzte Draft kann zurückgesetzt werden$/, key: "errors.server.onlyLastDraft" },
  { pattern: /^Pod hat noch keine Runde$/, key: "errors.server.podHasNoRound" },
  { pattern: /^Link ungültig$/, key: "errors.server.invalidJoinLink" },
  { pattern: /^Anmeldung ist geschlossen$/, key: "errors.server.registrationClosed" },
  { pattern: /^Gäste nur in Casual-Turnieren$/, key: "errors.server.guestsOnlyCasual" },
  { pattern: /^Name ist in diesem Turnier schon vergeben$/, key: "errors.server.nameTakenInTournament" },
  { pattern: /^Name gehört zu einem Account\. Bitte mit Passwort beitreten\.$/, key: "errors.server.nameIsAccount" },
  { pattern: /^Gast nicht gefunden$/, key: "errors.server.guestNotFound" },
  { pattern: /^Gäste haben nur Zugriff auf ihr Turnier$/, key: "errors.server.guestOutsideTournament" },
  { pattern: /^Casual-Turnier hat schon einen Cube$/, key: "errors.server.casualHasCube" },
  { pattern: /^Casual-Turnier hat kein Voting$/, key: "errors.server.casualNoVoting" },
  { pattern: /^Casual-Turnier ohne Fotos$/, key: "errors.server.casualNoPhotos" },
  { pattern: /^Zu viele Spieler für einen Cube \(höchstens 11\)$/, key: "errors.server.casualTooManyPlayers" },
  { pattern: /^Nur für Sysadmins$/, key: "errors.server.sysadminOnly" },
  { pattern: /^Kein Zugriff auf die Verwaltung$/, key: "errors.server.noStaffAccess" },
  { pattern: /^Nur für TOs und Bereichsleitungen$/, key: "errors.server.organizerOnly" },
  { pattern: /^Kein Zugriff auf dieses Turnier$/, key: "errors.server.noTournamentAccess" },
  { pattern: /^Kein Zugriff auf diesen Bereich$/, key: "errors.server.noAreaAccess" },
  { pattern: /^Kein Recht, diesen Cube zu bearbeiten$/, key: "errors.server.noCubeAccess" },
  { pattern: /^Nur Sysadmins verschieben Turniere$/, key: "errors.server.moveSysadminOnly" },
  { pattern: /^Kein Recht in diesem Bereich$/, key: "errors.server.noRightInArea" },
  { pattern: /^Nur TOs und Bereichsleitungen ändern den Besitzer$/, key: "errors.server.ownerChangeOrganizerOnly" },
  { pattern: /^Nur Sysadmins ernennen Bereichsleitungen$/, key: "errors.server.leadSysadminOnly" },
  { pattern: /^Bereich nicht gefunden$/, key: "errors.server.areaNotFound" },
  { pattern: /^Nicht im Team$/, key: "errors.server.notInTeam" },
  { pattern: /^Keine Rolle in diesem Bereich$/, key: "errors.server.noRoleInArea" },
  { pattern: /^User not found$/, key: "errors.server.userNotFound" },
  { pattern: /^Bereich gibt es schon$/, key: "errors.server.areaExists" },
  { pattern: /^Standard-Bereich kann nicht gelöscht werden$/, key: "errors.server.defaultAreaUndeletable" },
  { pattern: /^Bereich hat noch Turniere$/, key: "errors.server.areaHasTournaments" },
  { pattern: /^Team braucht mindestens eine Person$/, key: "errors.server.teamNeedsMember" },
  { pattern: /^Es muss mindestens einen Sysadmin geben$/, key: "errors.server.lastSysadmin" },
  { pattern: /^Gäste können keine Rolle bekommen$/, key: "errors.server.guestNoRole" },
  { pattern: /^Gäste können keine Cubes besitzen$/, key: "errors.server.guestNoCube" },
  { pattern: /^Bitte alle Anmeldefragen beantworten$/, key: "errors.server.signupAnswersMissing" },
  { pattern: /^\{payment_details\}: durch echte Zahlungsdaten ersetzen$/, key: "adminTournament.signupFlowPaymentDetailsMissing" },
  { pattern: /^Bitte eine gültige E-Mail-Adresse angeben$/, key: "errors.server.signupEmailInvalid" },
  { pattern: /^Ungültige Auswahl$/, key: "errors.server.signupOptionInvalid" },
  { pattern: /^Frage mit Antworten würde gelöscht$/, key: "errors.server.signupQuestionAnswered" },
  { pattern: /^Die Mail konnte nicht verschickt werden\.$/, key: "errors.server.mailFailed" },
  { pattern: /^Bestätigungsmail nicht verfügbar$/, key: "errors.server.completionUnavailable" },
  // Formerly translateError on the admin page; matched anywhere, any case.
  { pattern: /missing pool\/deck photo/i, key: "translateError.missingPoolDeck", values: playerCount },
  { pattern: /missing returned photo/i, key: "translateError.missingReturned", values: playerCount },
  { pattern: /unreported match/i, key: "translateError.unreportedMatch" },
  { pattern: /unresolved match conflict/i, key: "translateError.unresolvedConflict" },
  { pattern: /max 3 swiss rounds/i, key: "translateError.maxSwissRounds" },
];

/** The text after "<field>: " in a validation message (Pydantic or the server's own). */
const VALIDATION_MESSAGES: Rule[] = [
  { pattern: /^String should have at least (\d+) characters?$/, key: "errors.validation.minLength",
    values: (m) => ({ count: Number(m[1]) }) },
  { pattern: /^String should have at most (\d+) characters?$/, key: "errors.validation.maxLength",
    values: (m) => ({ count: Number(m[1]) }) },
  { pattern: /^Input should be greater than or equal to (-?\d+(?:\.\d+)?)$/, key: "errors.validation.minValue",
    values: (m) => ({ value: m[1] }) },
  { pattern: /^Input should be less than or equal to (-?\d+(?:\.\d+)?)$/, key: "errors.validation.maxValue",
    values: (m) => ({ value: m[1] }) },
  { pattern: /^Field required$/, key: "errors.validation.required" },
  { pattern: /^Input should be a finite number$/, key: "errors.validation.finite" },
  { pattern: /^Extra inputs are not permitted$/, key: "errors.validation.unknownField" },
  { pattern: /^mindestens (\d+) Zeichen$/, key: "errors.validation.minLength",
    values: (m) => ({ count: Number(m[1]) }) },
  { pattern: /^(\d+) bis (\d+) Zeichen$/, key: "errors.validation.lengthRange",
    values: (m) => ({ min: m[1], max: m[2] }) },
  { pattern: /^darf nicht leer sein$/, key: "errors.validation.notEmpty" },
  { pattern: /^darf nicht 0 sein$/, key: "errors.validation.notZero" },
  { pattern: /^Casual-Turnier braucht genau einen Cube$/, key: "errors.validation.casualOneCube" },
  { pattern: /^Bitte einen Bereich wählen$/, key: "errors.validation.chooseArea" },
];

/** Field names in validation messages → the label the form shows. */
const FIELD_LABELS: Record<string, string> = {
  password: "errors.fields.password",
  new_password: "errors.fields.password",
  current_password: "errors.fields.currentPassword",
  username: "errors.fields.username",
  name: "errors.fields.name",
  max_rounds: "errors.fields.maxRounds",
  minutes: "errors.fields.minutes",
  max_players: "errors.fields.maxPlayers",
  cube_ids: "errors.fields.cubes",
  area_id: "errors.fields.area",
  first_name: "errors.fields.firstName",
  last_name: "errors.fields.lastName",
};

function lookup(rules: Rule[], message: string, t: TFunction): string | null {
  for (const rule of rules) {
    const match = message.match(rule.pattern);
    if (match) return t(rule.key, rule.values?.(match, message) ?? {});
  }
  return null;
}

/** One part of a message: a whole known message, or "<field>: <text>". */
function translatePart(part: string, t: TFunction): string {
  const known = lookup(SERVER_MESSAGES, part, t);
  if (known !== null) return known;
  const validation = part.match(/^([A-Za-z_][\w.]*): (.+)$/s);
  if (!validation) return part;
  const [, field, text] = validation;
  const label = field in FIELD_LABELS ? t(FIELD_LABELS[field]) : field;
  return `${label}: ${lookup(VALIDATION_MESSAGES, text, t) ?? text}`;
}

/**
 * A known server message in the selected language. Validation messages
 * ("<field>: <text>", several joined with "; ") are translated part by part.
 * An unknown message comes back unchanged.
 */
export function translateServerMessage(message: string, t: TFunction): string {
  const known = lookup(SERVER_MESSAGES, message, t);
  if (known !== null) return known;
  return message.split("; ").map((part) => translatePart(part, t)).join("; ");
}

/** The text a user sees for a caught error. Never empty. */
export function describeError(error: unknown, t: TFunction): string {
  if (error instanceof ApiError) {
    if (error.detail) return translateServerMessage(error.detail, t);
    if (error.status === 413) return t("errors.tooLarge");
    if (UNAVAILABLE_STATUSES.includes(error.status)) return t("errors.serverUnavailable");
    return t("errors.requestFailed", { status: error.status });
  }
  // A timeout via AbortController; DOMException is not an Error everywhere.
  if (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError") {
    return t("errors.timeout");
  }
  // How fetch reports that the request did not reach the server.
  if (error instanceof TypeError) return t("errors.noConnection");
  if (error instanceof Error && error.message) return error.message;
  return t("errors.unknown");
}

/**
 * A failed action (a save, a photo load): the server's own text says what
 * went wrong; any other reason (no connection, a proxy error) gets the action
 * named in front, e.g. "Fotos konnten nicht geladen werden: Keine Verbindung …".
 */
export function describeFailure(error: unknown, action: string, t: TFunction): string {
  const reason = describeError(error, t);
  return error instanceof ApiError && error.detail ? reason : `${action}: ${reason}`;
}
