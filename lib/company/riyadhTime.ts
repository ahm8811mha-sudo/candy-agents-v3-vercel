/**
 * Calendar dates in the company's own time zone (Asia/Riyadh, UTC+3, no DST).
 *
 * Due dates are stored as plain dates (YYYY-MM-DD) and read as Riyadh days.
 * Taking "today" from toISOString() gave the UTC date, which between 00:00 and
 * 03:00 Riyadh is still yesterday: a "+3 days" due date set at 01:50 on 5/12
 * came out as 7/12 in a note while the step showed 8/12. Every "today", every
 * computed due date and every date in a message goes through here.
 */

const RIYADH_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;

/** Today's date in Riyadh as YYYY-MM-DD. */
export function riyadhToday(now: Date = new Date()): string {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

/** A plain date plus whole calendar days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Day of week of a plain date: 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
}

/** Sunday to Thursday is the working week; Friday and Saturday are the weekend. */
export function isWorkingDay(date: string): boolean {
  const day = weekday(date);
  return day !== 5 && day !== 6;
}

/** The date that is `days` working days after `date` (the start day itself is not counted). */
export function addWorkingDays(date: string, days: number): string {
  let current = date.slice(0, 10);
  let left = Math.max(0, Math.floor(days));
  while (left > 0) {
    current = addDays(current, 1);
    if (isWorkingDay(current)) left -= 1;
  }
  return current;
}

/** Whole days from one plain date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY_MS);
}

/** A stored date as the team writes it: 8/12/2026. */
export function arDate(date: string | null | undefined): string {
  if (!date) return "—";
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return `${d}/${m}/${y}`;
}
