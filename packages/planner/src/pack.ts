// The slot packer (3.3): turns the free time of the coming days into half-hour blocks of open tasks.
// Pure: the days come from resolveWeek, the tasks and the blocks that stay from the database.
import { blocks as blocksTime, SLOT, type DayView } from "./availability";

const MINUTE = 60_000;
const SLOT_MS = SLOT * MINUTE;

/** Minutes of blocks in a row before a half-hour break (owner's choice). */
export const BREAK_AFTER_MIN = 90;
/** Most minutes one game or project gets in a day, so a day has variety. */
export const CAP_PER_DAY_MIN = 180;
/** What a task with no estimate is planned for. */
export const DEFAULT_ESTIMATE_MIN = 60;
/** The kind of the blocks the template's work hours become. Hard: the packer never moves them. */
export const WORK_KIND = "Work";

export interface PackTask {
  id: string;
  title: string;
  /** Whose time it is, for the daily cap: the game, the project, or the task alone. */
  group: string;
  /** What its blocks are called: the game's name, the project, or "Task". */
  label: string;
  estimateMin: number | null;
  priority: number;
  dueAt: Date | null;
  createdAt: Date;
  /** Minutes already spent in blocks that stay (done or under way). */
  spentMin?: number;
  /** Pins (3.4.1): the weekdays it may go on (0 Monday; empty or absent: any day)... */
  weekdays?: readonly number[];
  /** ...and the hours, in minutes of the day (absent: any time in the play hours). */
  fromMin?: number | null;
  toMin?: number | null;
}

/** A block the packer leaves alone: done, skipped, under way, or already started. */
export interface KeptBlock {
  startsAt: Date;
  endsAt: Date;
}

/** "focus": a task keeps going until it is done (fewer switches). "spread": a bit of each every day. */
export type PackMode = "focus" | "spread";

export interface PackOptions {
  /** Only slots that start at or after this are filled. */
  now: Date;
  /** Minutes of blocks in a row before a break. */
  breakAfterMin?: number;
  /** How long the break is. */
  breakMin?: number;
  /** Most minutes one game or project gets in a day; null: no limit. */
  capPerDayMin?: number | null;
  /** Most minutes of tasks in a day; null: no limit. */
  maxPerDayMin?: number | null;
  /** The shortest block worth planning (a task's last bit may be shorter). */
  minBlockMin?: number;
  mode?: PackMode;
  defaultEstimateMin?: number;
  /** The end of the last day planned: a task due before it is a hard demand. */
  until?: Date;
}

export interface PackedBlock {
  day: string;
  startsAt: Date;
  endsAt: Date;
  kind: string;
  taskId: string | null;
  /** The packer's plain goal: the task's title. The nightly AI pass (3.4) makes it concrete. */
  goal: string | null;
}

export interface Unplaced {
  taskId: string;
  title: string;
  /** Minutes of its estimate left without a block. */
  minutes: number;
  dueAt: Date | null;
  /** "due": it does not fit before its due date. "room": the coming days are full. */
  reason: "due" | "room";
}

export interface PackResult {
  blocks: PackedBlock[];
  unplaced: Unplaced[];
}

interface Slot {
  day: string;
  weekday: number;
  /** Minute of the day on the account's clock. */
  min: number;
  start: number;
  end: number;
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

/** Estimate in whole slots, at least one. */
const slotsFor = (min: number) => Math.max(1, Math.ceil(min / SLOT));

/**
 * The order tasks are offered in. Tasks due within the days being planned go first, soonest first
 * (the plan's "hard demands"), overdue ones before all; then the rest by priority, due date, age.
 */
export function taskOrder(tasks: readonly PackTask[], horizonEnd: Date): PackTask[] {
  const due = (t: PackTask) => (t.dueAt && t.dueAt < horizonEnd ? t.dueAt.getTime() : null);
  return [...tasks].sort((a, b) => {
    const da = due(a);
    const db = due(b);
    if (da !== null || db !== null) {
      if (da === null) return 1;
      if (db === null) return -1;
      if (da !== db) return da - db;
    }
    return (
      b.priority - a.priority ||
      (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id)
    );
  });
}

/**
 * Fills the free half-hours of `days` with open tasks, and turns work hours into hard blocks.
 *
 * 1. Slots: each free window in half-hours, less the slots calendar events or kept blocks take,
 *    and less the ones already started.
 * 2. Hard demands: work hours become blocks; tasks due in these days are offered first.
 * 3. Value fill, slot by slot. In focus mode the task the previous slot had keeps going while it
 *    can (fewer switches), else the first task in order that fits. In spread mode each task gets a
 *    share a day (its time over the days left), and the task with the least time that day goes next.
 *    A task fits a slot when it has time left, is not past its due date, is pinned to that day and
 *    hour (or not pinned), and its game is under its cap for the day. A new block starts only where
 *    it can last the shortest block.
 * 4. Breaks: after the set minutes of blocks in a row, the next break's worth of slots stays free;
 *    and a day stops at its most minutes of tasks.
 */
export function pack(
  days: readonly DayView[],
  tasks: readonly PackTask[],
  kept: readonly KeptBlock[],
  options: PackOptions,
): PackResult {
  const now = options.now.getTime();
  const breakAfter = options.breakAfterMin ?? BREAK_AFTER_MIN;
  const breakSlots = Math.max(1, Math.ceil((options.breakMin ?? SLOT) / SLOT));
  const cap = options.capPerDayMin === undefined ? CAP_PER_DAY_MIN : options.capPerDayMin;
  const dayMax = options.maxPerDayMin ?? null;
  const minSlots = Math.max(1, Math.ceil((options.minBlockMin ?? SLOT) / SLOT));
  const mode = options.mode ?? "focus";
  const fallback = options.defaultEstimateMin ?? DEFAULT_ESTIMATE_MIN;
  const keptSpans = kept.map((k) => [k.startsAt.getTime(), k.endsAt.getTime()] as const);
  const isKept = (s: number, e: number) => keptSpans.some(([a, b]) => overlaps(s, e, a, b));

  const out: PackedBlock[] = [];

  // Work hours: hard blocks, as the template paints them.
  for (const d of days) {
    for (const w of d.windows) {
      if (w.kind !== "work") continue;
      const s = w.startsAt.getTime();
      const e = w.endsAt.getTime();
      if (e <= now || isKept(s, e)) continue;
      out.push({
        day: d.day,
        startsAt: w.startsAt,
        endsAt: w.endsAt,
        kind: WORK_KIND,
        taskId: null,
        goal: null,
      });
    }
  }

  const horizonEnd =
    options.until?.getTime() ??
    Math.max(now, ...days.flatMap((d) => d.windows.map((w) => w.endsAt.getTime())));
  const order = taskOrder(tasks, new Date(horizonEnd));
  const left = new Map(
    order.map((t) => [t.id, slotsFor(t.estimateMin ?? fallback) * SLOT - (t.spentMin ?? 0)]),
  );

  const daySlots = days.map((d) => {
    const busy = d.events
      .filter(blocksTime)
      .map((e) => [e.startsAt.getTime(), e.endsAt.getTime()] as const);
    const slots: Slot[] = [];
    for (const w of d.windows) {
      if (w.kind !== "free") continue;
      const end = w.endsAt.getTime();
      for (
        let s = w.startsAt.getTime(), m = w.startMin;
        s + SLOT_MS <= end;
        s += SLOT_MS, m += SLOT
      ) {
        const e = s + SLOT_MS;
        if (s < now || isKept(s, e) || busy.some(([a, b]) => overlaps(s, e, a, b))) continue;
        slots.push({ day: d.day, weekday: d.weekday, min: m, start: s, end: e });
      }
    }
    return slots.sort((a, b) => a.start - b.start);
  });

  const pinned = (t: PackTask, s: Slot) =>
    (!t.weekdays?.length || t.weekdays.includes(s.weekday)) &&
    (t.fromMin == null || s.min >= t.fromMin) &&
    (t.toMin == null || s.min + SLOT <= t.toMin);

  // Spread: a task's share a day is its time over the days it can use, in whole slots.
  const share = new Map(
    order.map((t) => {
      const days = Math.max(1, daySlots.filter((x) => x.some((s) => pinned(t, s))).length);
      const slots = Math.ceil(Math.max(0, left.get(t.id)!) / SLOT / days);
      return [t.id, Math.max(minSlots, slots) * SLOT];
    }),
  );

  for (const slots of daySlots) {
    const used = new Map<string, number>(); // per game or project
    const usedTask = new Map<string, number>();
    let total = 0;
    let run = 0;
    let prevEnd: number | null = null;
    let prev: PackTask | null = null;
    let rest = 0;

    const dueOk = (t: PackTask, s: Slot) =>
      // An overdue task has no date left to miss; a task due later must end its block in time.
      !t.dueAt || t.dueAt.getTime() <= now || s.end <= t.dueAt.getTime();
    /** True when `t` can take `n` more slots today. */
    const room = (t: PackTask, n: number) =>
      (left.get(t.id) ?? 0) > 0 &&
      (cap === null || (used.get(t.group) ?? 0) + n * SLOT <= cap) &&
      (dayMax === null || total + n * SLOT <= dayMax) &&
      (mode === "focus" || (usedTask.get(t.id) ?? 0) + n * SLOT <= share.get(t.id)!);
    const fits = (t: PackTask, s: Slot) => room(t, 1) && pinned(t, s) && dueOk(t, s);
    /** A new block of `t` at slots[i] must last the shortest block, in a row and before a break. */
    const canStart = (t: PackTask, i: number) => {
      const need = Math.min(minSlots, Math.ceil((left.get(t.id) ?? 0) / SLOT));
      if (need < 1 || run + need * SLOT > breakAfter || !room(t, need)) return false;
      for (let j = i; j < i + need; j++) {
        const s = slots[j];
        if (!s || !pinned(t, s) || !dueOk(t, s)) return false;
        if (j > i && slots[j - 1]!.end !== s.start) return false;
      }
      return true;
    };

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i]!;
      if (rest > 0) {
        rest--;
        prevEnd = null;
        continue;
      }
      if (prevEnd !== s.start) {
        run = 0;
        prev = null;
      }
      if (run >= breakAfter) {
        // The break: this slot and the rest of the break stay free; then a new run starts.
        rest = breakSlots - 1;
        run = 0;
        prev = null;
        prevEnd = null;
        continue;
      }
      if (dayMax !== null && total + SLOT > dayMax) break;
      let t: PackTask | undefined;
      if (prev && fits(prev, s)) t = prev;
      else {
        const ready = order.filter((x) => x !== prev && canStart(x, i));
        t =
          mode === "spread"
            ? ready.reduce<PackTask | undefined>(
                (best, x) =>
                  !best || (usedTask.get(x.id) ?? 0) < (usedTask.get(best.id) ?? 0) ? x : best,
                undefined,
              )
            : ready[0];
      }
      if (!t) {
        prevEnd = null;
        continue;
      }
      left.set(t.id, left.get(t.id)! - SLOT);
      used.set(t.group, (used.get(t.group) ?? 0) + SLOT);
      usedTask.set(t.id, (usedTask.get(t.id) ?? 0) + SLOT);
      total += SLOT;
      const last = out.at(-1);
      if (prev === t && last && last.taskId === t.id && last.endsAt.getTime() === s.start) {
        last.endsAt = new Date(s.end);
      } else {
        out.push({
          day: s.day,
          startsAt: new Date(s.start),
          endsAt: new Date(s.end),
          kind: t.label,
          taskId: t.id,
          goal: t.title,
        });
      }
      run += SLOT;
      prevEnd = s.end;
      prev = t;
    }
  }

  const unplaced: Unplaced[] = [];
  for (const t of order) {
    const minutes = left.get(t.id)!;
    if (minutes <= 0) continue;
    const due = !!t.dueAt && t.dueAt.getTime() > now && t.dueAt.getTime() <= horizonEnd;
    unplaced.push({
      taskId: t.id,
      title: t.title,
      minutes,
      dueAt: t.dueAt,
      reason: due ? "due" : "room",
    });
  }

  out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return { blocks: out, unplaced };
}
