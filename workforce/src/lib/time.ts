/**
 * Timezone model
 * --------------
 * Every shift stores two absolute UTC instants (`startAt`, `endAt`), the IANA
 * timezone of its location, and a `businessDate` (YYYY-MM-DD) derived from the
 * start instant in that timezone. Nothing here relies on the server's or the
 * browser's local timezone: formatting always goes through `Intl` with an
 * explicit `timeZone`, so overnight shifts, DST transitions and employees who
 * travel all render correctly.
 */

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function partsOf(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) out[part.type] = part.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
  };
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Business date (YYYY-MM-DD) of an instant in a given timezone. */
export function businessDate(date: Date, timeZone: string): string {
  const p = partsOf(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Wall-clock minutes since midnight for an instant in a timezone. */
export function minutesSinceMidnight(date: Date, timeZone: string): number {
  const p = partsOf(date, timeZone);
  return p.hour * 60 + p.minute;
}

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Parse a YYYY-MM-DD string into a UTC-noon Date (calendar math only). */
export function parseISODate(value: string): Date {
  if (!ISO_DATE_RE.test(value)) throw new Error(`Invalid ISO date: ${value}`);
  return new Date(`${value}T12:00:00.000Z`);
}

export function isISODate(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE_RE.test(value) && !Number.isNaN(parseISODate(value).getTime());
}

export function toISODate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDaysISO(value: string, days: number): string {
  const d = parseISODate(value);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}

export function compareISODate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Monday of the business week containing `value`. */
export function startOfWeekISO(value: string): string {
  const d = parseISODate(value);
  const day = d.getUTCDay(); // 0 = Sunday
  const diff = (day + 6) % 7;
  return addDaysISO(value, -diff);
}

export function weekDatesISO(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysISO(weekStart, i));
}

export function endOfMonthISO(year: number, monthIndex: number): string {
  const last = new Date(Date.UTC(year, monthIndex + 1, 0, 12));
  return toISODate(last);
}

/** Six-week grid (Monday-first) covering the month that `anchor` falls in. */
export function monthGridISO(anchor: string): string[][] {
  const d = parseISODate(anchor);
  const firstOfMonth = toISODate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 12)));
  const gridStart = startOfWeekISO(firstOfMonth);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDaysISO(gridStart, week * 7 + day)),
  );
}

export function monthOf(value: string): { year: number; monthIndex: number } {
  const d = parseISODate(value);
  return { year: d.getUTCFullYear(), monthIndex: d.getUTCMonth() };
}

export function addMonthsISO(value: string, delta: number): string {
  const d = parseISODate(value);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, 1, 12));
  return toISODate(target);
}

export function isSameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

const TIME_FMT_CACHE = new Map<string, Intl.DateTimeFormat>();
function timeFormatter(timeZone: string) {
  let f = TIME_FMT_CACHE.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
    TIME_FMT_CACHE.set(timeZone, f);
  }
  return f;
}

export function formatTime(date: Date, timeZone: string): string {
  return timeFormatter(timeZone).format(date).replace(/\s/g, " ");
}

/** Short time zone label, e.g. "EST" / "PDT", for cross-location shifts. */
export function timeZoneAbbreviation(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(date);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
}

export function formatDateTime(date: Date, timeZone: string): string {
  return `${formatISODateShort(businessDate(date, timeZone))} · ${formatTime(date, timeZone)}`;
}

export function formatISODateLong(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parseISODate(value));
}

export function formatISODateShort(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(parseISODate(value));
}

export function formatISODateMedium(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(parseISODate(value));
}

export function formatMonthYear(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(parseISODate(value));
}

export function weekdayLong(value: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(
    parseISODate(value),
  );
}

export function weekdayShort(value: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(
    parseISODate(value),
  );
}

export function dayNumber(value: string): number {
  return parseISODate(value).getUTCDate();
}

export function weekdayIndex(value: string): number {
  return parseISODate(value).getUTCDay();
}

/**
 * Human label for a shift's wall-clock span, e.g. "3:00 PM – 11:30 PM".
 * Overnight shifts are marked explicitly instead of silently looking reversed.
 */
export function formatShiftRange(
  start: Date,
  end: Date,
  timeZone: string,
  businessDateValue: string,
): string {
  const startLabel = formatTime(start, timeZone);
  const endLabel = formatTime(end, timeZone);
  const endsNextDay = businessDate(end, timeZone) !== businessDateValue;
  return `${startLabel} – ${endLabel}${endsNextDay ? " (+1 day)" : ""}`;
}

/** Elapsed minutes between two absolute instants. */
export function elapsedMinutes(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

/** Paid minutes = elapsed time minus the unpaid break. */
export function paidMinutes(start: Date, end: Date, breakMinutes: number): number {
  return Math.max(0, elapsedMinutes(start, end) - Math.max(0, breakMinutes));
}

export function hoursFromMinutes(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatHours(minutes: number): string {
  const hours = hoursFromMinutes(minutes);
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(2).replace(/0$/, "");
}

/** Offset of a timezone at a given instant, in milliseconds. */
export function tzOffsetMs(date: Date, timeZone: string): number {
  const p = partsOf(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - (date.getTime() - date.getMilliseconds());
}

/**
 * Convert a wall-clock time in `timeZone` to an absolute UTC instant.
 *
 * Used by the scheduler and seed data. For the ambiguous hour when clocks go
 * back, the earlier instant is chosen; for the skipped hour when clocks go
 * forward, the offset after the transition is used.
 */
export function zonedTimeToUtc(
  dateISO: string,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naive = Date.parse(`${dateISO}T${pad(hour)}:${pad(minute)}:00.000Z`);
  const firstOffset = tzOffsetMs(new Date(naive), timeZone);
  let utc = naive - firstOffset;
  const secondOffset = tzOffsetMs(new Date(utc), timeZone);
  if (secondOffset !== firstOffset) utc = naive - secondOffset;
  return new Date(utc);
}

/** "09:30" → 570 */
export function timeInputToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 570 → "09:30" */
export function minutesToTimeInput(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** 570 → "9:30 AM" */
export function minutesToLabel(minutes: number | null | undefined): string {
  if (minutes == null) return "—";
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const suffix = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad(mm)} ${suffix}`;
}

/** Inclusive list of business dates between two ISO dates. */
export function dateRangeISO(start: string, end: string): string[] {
  if (compareISODate(start, end) > 0) return [];
  const out: string[] = [];
  let current = start;
  let guard = 0;
  while (compareISODate(current, end) <= 0 && guard < 400) {
    out.push(current);
    current = addDaysISO(current, 1);
    guard += 1;
  }
  return out;
}

export function daysBetweenISO(a: string, b: string): number {
  return Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / 86_400_000);
}

/** "in 2 days" / "tomorrow" / "today" style relative label for a business date. */
export function relativeDayLabel(target: string, today: string): string {
  const diff = daysBetweenISO(today, target);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return `In ${diff} days`;
  return formatISODateShort(target);
}

export function monthLabelRange(start: string, end: string): string {
  return `${formatISODateMedium(start)} – ${formatISODateMedium(end)}`;
}
