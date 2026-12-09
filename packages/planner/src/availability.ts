// Availability: the weekly template, the dates that replace it, and what calendar events leave free.
import { addDays, atMinute, DAY_MINUTES, dayAtUtc, utcDay, weekday } from "./time";

/**
 * What you paint (3.4.1, owner's choice: paint what is taken). "work": your job's hours, hard,
 * never moved. "busy": unavailable (sleep, meals, anything else). Every half-hour left unpainted is
 * free, within your play hours and days, and the packer fills it.
 */
export const KINDS = ["work", "busy"] as const;
export type Kind = (typeof KINDS)[number];
/** A resolved day also has its free windows: what is left unpainted inside the play hours. */
export type DayKind = Kind | "free";

/** The planner's grain: half-hour slots, 48 a day. */
export const SLOT = 30;
export const SLOTS = DAY_MINUTES / SLOT;

/** A window of one day, in minutes from midnight in the account's time zone. */
export interface Window {
  startMin: number;
  endMin: number;
  kind: Kind;
}

/** A window of the weekly template. `weekday` is 0 for Monday to 6 for Sunday. */
export interface Rule extends Window {
  weekday: number;
}

/** A date whose windows replace the template's. No windows: busy all day. */
export interface DayException {
  day: string;
  windows: Window[];
  note?: string | null;
}

/** A calendar event as the planner sees it. All-day events sit at UTC midnight, `endsAt` exclusive. */
export interface PlannerEvent {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  busy: boolean;
  feed?: string;
}

/** Only timed events the calendar does not mark free take time away (owner's choice). */
export const blocks = (e: Pick<PlannerEvent, "allDay" | "busy">) => e.busy && !e.allDay;

export class WindowError extends Error {}

/**
 * Checks windows and joins touching ones of the same kind. Windows sit on the half-hour grid,
 * within the day, and never overlap: a slot is work, busy, or unpainted (free).
 */
export function normalizeWindows(windows: readonly Window[]): Window[] {
  for (const w of windows) {
    if (!KINDS.includes(w.kind)) throw new WindowError(`unknown kind: ${String(w.kind)}`);
    for (const m of [w.startMin, w.endMin]) {
      if (!Number.isInteger(m) || m < 0 || m > DAY_MINUTES || m % SLOT !== 0) {
        throw new WindowError("times must be on the half hour, within the day");
      }
    }
    if (w.endMin <= w.startMin) throw new WindowError("a window must end after it starts");
  }
  const sorted = [...windows].sort((a, b) => a.startMin - b.startMin);
  const out: Window[] = [];
  for (const w of sorted) {
    const last = out.at(-1);
    if (last && w.startMin < last.endMin) throw new WindowError("windows overlap");
    if (last && last.kind === w.kind && last.endMin === w.startMin) last.endMin = w.endMin;
    else out.push({ startMin: w.startMin, endMin: w.endMin, kind: w.kind });
  }
  return out;
}

/** One day's 48 slots, each a kind or null, as the grid paints them. */
export type Cells = (Kind | null)[];

export function windowsToCells(windows: readonly Window[]): Cells {
  const cells: Cells = Array.from({ length: SLOTS }, () => null);
  for (const w of windows) {
    for (let m = w.startMin; m < w.endMin; m += SLOT) cells[m / SLOT] = w.kind;
  }
  return cells;
}

export function cellsToWindows(cells: Cells): Window[] {
  const out: Window[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const kind = cells[i] ?? null;
    if (!kind) continue;
    const last = out.at(-1);
    if (last && last.kind === kind && last.endMin === i * SLOT) last.endMin += SLOT;
    else out.push({ startMin: i * SLOT, endMin: (i + 1) * SLOT, kind });
  }
  return out;
}

/** The template as seven days of windows, Monday first. */
export function templateDays(rules: readonly Rule[]): Window[][] {
  const days: Window[][] = Array.from({ length: 7 }, () => []);
  for (const r of rules)
    days[r.weekday]?.push({ startMin: r.startMin, endMin: r.endMin, kind: r.kind });
  return days.map((d) => normalizeWindows(d));
}

/** Seven days of windows back to rules, checking each day. */
export function templateRules(days: readonly (readonly Window[])[]): Rule[] {
  if (days.length !== 7) throw new WindowError("the template has seven days");
  return days.flatMap((d, weekday) => normalizeWindows(d).map((w) => ({ ...w, weekday })));
}

type Span = [start: number, end: number];

/** Minutes of `spans` (already sorted and apart) covered by `cuts`. */
function overlapMinutes(span: Span, cuts: readonly Span[]): number {
  // Merge the cuts first, so two events at once count once.
  const merged: Span[] = [];
  for (const [s, e] of [...cuts].sort((a, b) => a[0] - b[0])) {
    const a = Math.max(s, span[0]);
    const b = Math.min(e, span[1]);
    if (b <= a) continue;
    const last = merged.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged.reduce((n, [a, b]) => n + (b - a) / 60_000, 0);
}

export interface DayWindow {
  startMin: number;
  endMin: number;
  kind: DayKind;
  startsAt: Date;
  endsAt: Date;
  /** Minutes of this window that calendar events take. */
  busyMin: number;
}

export interface DayView {
  day: string;
  weekday: number;
  /** True when an exception replaces the template on this date. */
  changed: boolean;
  note: string | null;
  windows: DayWindow[];
  events: PlannerEvent[];
  /** Free minutes (unpainted, in the play hours), before and after calendar events. */
  freeMin: number;
  openMin: number;
  workMin: number;
}

export interface WeekInput {
  /** Any day: the week is the seven days from it. */
  start: string;
  tz: string;
  rules: readonly Rule[];
  exceptions: readonly DayException[];
  events: readonly PlannerEvent[];
  /** Where free time may fall (3.4.1). Without it, the whole of every day. */
  play?: Play;
}

/** The hours of each day, and the weekdays, that unpainted time counts as free. */
export interface Play {
  fromMin: number;
  toMin: number;
  /** Seven flags, Monday first. */
  days: readonly boolean[];
}

/** The unpainted parts of [from, to): the free windows. */
export function freeWindows(painted: readonly Window[], fromMin: number, toMin: number) {
  const out: { startMin: number; endMin: number }[] = [];
  let at = fromMin;
  for (const w of [...painted].sort((a, b) => a.startMin - b.startMin)) {
    if (w.endMin <= at) continue;
    if (w.startMin >= toMin) break;
    if (w.startMin > at) out.push({ startMin: at, endMin: Math.min(w.startMin, toMin) });
    at = Math.max(at, w.endMin);
  }
  if (at < toMin) out.push({ startMin: at, endMin: toMin });
  return out;
}

/** Each day of the week from `start`: its windows, its events, and the free time they leave. */
export function resolveWeek(input: WeekInput): DayView[] {
  const template = templateDays(input.rules);
  const byDay = new Map(input.exceptions.map((x) => [x.day, x]));
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(input.start, i);
    const wd = weekday(day);
    const exception = byDay.get(day);
    const painted = exception ? normalizeWindows(exception.windows) : template[wd]!;
    const play = input.play ?? { fromMin: 0, toMin: DAY_MINUTES, days: [] };
    const playing = !input.play || !!play.days[wd];
    const windows: { startMin: number; endMin: number; kind: DayKind }[] = [
      ...painted,
      ...(playing ? freeWindows(painted, play.fromMin, play.toMin) : []).map((w) => ({
        ...w,
        kind: "free" as const,
      })),
    ].sort((a, b) => a.startMin - b.startMin);
    const from = atMinute(day, 0, input.tz).getTime();
    const to = atMinute(day, DAY_MINUTES, input.tz).getTime();
    const allDayFrom = dayAtUtc(day).getTime();
    const events = input.events
      .filter((e) =>
        e.allDay
          ? e.startsAt.getTime() <= allDayFrom && e.endsAt.getTime() > allDayFrom
          : e.startsAt.getTime() < to && e.endsAt.getTime() > from,
      )
      .sort(
        (a, b) =>
          Number(b.allDay) - Number(a.allDay) || a.startsAt.getTime() - b.startsAt.getTime(),
      );
    const cuts: Span[] = events
      .filter(blocks)
      .map((e) => [e.startsAt.getTime(), e.endsAt.getTime()]);
    const resolved = windows.map((w): DayWindow => {
      const startsAt = atMinute(day, w.startMin, input.tz);
      const endsAt = atMinute(day, w.endMin, input.tz);
      return {
        ...w,
        startsAt,
        endsAt,
        busyMin: overlapMinutes([startsAt.getTime(), endsAt.getTime()], cuts),
      };
    });
    // Real minutes, so a window across a clock change counts the hour it gains or loses.
    const length = (w: DayWindow) => (w.endsAt.getTime() - w.startsAt.getTime()) / 60_000;
    const free = resolved.filter((w) => w.kind === "free");
    const freeMin = free.reduce((n, w) => n + length(w), 0);
    return {
      day,
      weekday: wd,
      changed: !!exception,
      note: exception?.note ?? null,
      windows: resolved,
      events,
      freeMin,
      openMin: freeMin - free.reduce((n, w) => n + w.busyMin, 0),
      workMin: resolved.filter((w) => w.kind === "work").reduce((n, w) => n + length(w), 0),
    };
  });
}

/** The date an all-day event starts on. */
export const allDayStart = (e: Pick<PlannerEvent, "startsAt">) => utcDay(e.startsAt);
