const deadlineFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** A deadline as `dd.MM.yyyy, HH:mm` in Berlin time, in every UI language. */
export function formatDeadline(iso: string): string {
  return deadlineFormat.format(new Date(iso));
}

/** Whole hours left until the deadline, at least 1. */
export function hoursUntil(iso: string): number {
  return Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 3_600_000));
}
