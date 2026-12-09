// Dates and time zones, with no library: Intl knows every IANA zone and its daylight-saving rules.
// A "day" is a calendar date string, YYYY-MM-DD, read in the account's time zone.

const MINUTE = 60_000;
export const DAY_MINUTES = 1440;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a zone this runtime knows, such as "Europe/Paris" or "UTC". */
export function isTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface WallClock {
  year: number;
  month: number; // 1 to 12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** What a clock in `tz` shows at this instant. */
export function wallClock(at: Date, tz: string): WallClock {
  const parts: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(at)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Minutes `tz` is ahead of UTC at this instant. */
export function offsetMinutes(at: Date, tz: string): number {
  const w = wallClock(at, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / MINUTE);
}

/**
 * The instant a clock in `tz` shows this wall-clock time. In the spring-forward gap (02:30 that never
 * happens) it gives the time just after the gap; in the autumn overlap, the first of the two.
 */
export function fromWallClock(w: WallClock, tz: string): Date {
  const naive = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // Two passes settle the offset, as it can change between the guess and the answer.
  let guess = naive - offsetMinutes(new Date(naive), tz) * MINUTE;
  const second = naive - offsetMinutes(new Date(guess), tz) * MINUTE;
  if (second !== guess) {
    // In a gap neither offset gives back the same clock: take the later (summer) instant.
    guess = Math.max(guess, second);
  } else {
    // In an overlap, an hour earlier may show the same clock too: keep the earlier.
    const earlier = guess - 60 * MINUTE;
    const e = wallClock(new Date(earlier), tz);
    if (e.hour === w.hour && e.minute === w.minute && e.day === w.day) guess = earlier;
  }
  return new Date(guess);
}

export function parseDay(day: string): { year: number; month: number; day: number } | null {
  const m = DAY_RE.exec(day);
  if (!m) return null;
  const [year, month, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(year, month - 1, d));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) return null;
  if (check.getUTCDate() !== d) return null;
  return { year, month, day: d };
}

export const isDay = (day: string) => parseDay(day) !== null;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const dayString = (d: Date) =>
  `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** The day `n` days after `day` (calendar arithmetic, no time zone involved). */
export function addDays(day: string, n: number): string {
  const p = parseDay(day);
  if (!p) throw new Error(`not a day: ${day}`);
  return dayString(new Date(Date.UTC(p.year, p.month - 1, p.day + n)));
}

/** 0 for Monday to 6 for Sunday. */
export function weekday(day: string): number {
  const p = parseDay(day);
  if (!p) throw new Error(`not a day: ${day}`);
  return (new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() + 6) % 7;
}

/** The Monday of the week holding `day`. */
export const mondayOf = (day: string) => addDays(day, -weekday(day));

/** The date a clock in `tz` shows at this instant. */
export function dayIn(at: Date, tz: string): string {
  const w = wallClock(at, tz);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/** The instant `minute` minutes into `day` in `tz`. 1440 is the next day's midnight. */
export function atMinute(day: string, minute: number, tz: string): Date {
  const d = minute >= DAY_MINUTES ? addDays(day, 1) : day;
  const m = minute % DAY_MINUTES;
  const p = parseDay(d)!;
  return fromWallClock(
    {
      year: p.year,
      month: p.month,
      day: p.day,
      hour: Math.floor(m / 60),
      minute: m % 60,
      second: 0,
    },
    tz,
  );
}

/** A date at UTC midnight, the way all-day events and Postgres DATE columns keep it. */
export const dayAtUtc = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const utcDay = (at: Date) => dayString(at);

/** "HH:MM" for a minute of the day; 1440 reads 24:00. */
export const hhmm = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
