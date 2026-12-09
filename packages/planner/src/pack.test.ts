import { describe, expect, it } from "vitest";
import { freeWindows, resolveWeek, type PlannerEvent, type Rule } from "./availability";
import { pack, taskOrder, WORK_KIND, type PackTask } from "./pack";
import { atMinute, hhmm, wallClock } from "./time";

const PARIS = "Europe/Paris";
const h = (n: number) => n * 60;
// Monday 2026-12-14.
const MON = "2026-12-14";
const at = (day: string, min: number) => atMinute(day, min, PARIS);
const clock = (d: Date) => {
  const w = wallClock(d, PARIS);
  return hhmm(w.hour * 60 + w.minute);
};

type W = { startMin: number; endMin: number; kind: "free" | "work" };
/** A week where the windows given are free or work, and everything else is painted busy. */
const week = (days: Record<number, W[]>, events: PlannerEvent[] = [], start = MON) => {
  const rules: Rule[] = [];
  for (let wd = 0; wd < 7; wd++) {
    const ws = days[wd] ?? [];
    for (const w of ws) if (w.kind === "work") rules.push({ ...w, kind: "work", weekday: wd });
    const taken = ws.map((w) => ({ ...w, kind: "busy" as const }));
    for (const b of freeWindows(taken, 0, 1440)) rules.push({ ...b, kind: "busy", weekday: wd });
  }
  return resolveWeek({ start, tz: PARIS, rules, exceptions: [], events });
};

let n = 0;
const task = (o: Partial<PackTask> = {}): PackTask => {
  n++;
  return {
    id: o.id ?? `t${n}`,
    title: o.title ?? `Task ${n}`,
    group: o.group ?? `g${n}`,
    label: o.label ?? "GTA 6",
    estimateMin: "estimateMin" in o ? o.estimateMin! : 60,
    priority: o.priority ?? 0,
    dueAt: o.dueAt ?? null,
    createdAt: o.createdAt ?? new Date(2026, 0, n),
    spentMin: o.spentMin,
    weekdays: o.weekdays,
    fromMin: o.fromMin,
    toMin: o.toMin,
  };
};

const free = (from: number, to: number): W => ({ startMin: from, endMin: to, kind: "free" });
const work = (from: number, to: number): W => ({ startMin: from, endMin: to, kind: "work" });
const before = new Date("2026-12-13T12:00:00Z");
const spans = (blocks: { startsAt: Date; endsAt: Date }[]) =>
  blocks.map((b) => `${clock(b.startsAt)}-${clock(b.endsAt)}`);

describe("pack", () => {
  it("fills free time with a task up to its estimate, in one block", () => {
    const t = task({ estimateMin: 90 });
    const r = pack(week({ 0: [free(h(19), h(23))] }), [t], [], { now: before });
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0]).toMatchObject({ day: MON, kind: "GTA 6", taskId: t.id, goal: t.title });
    expect(spans(r.blocks)).toEqual(["19:00-20:30"]);
    expect(r.unplaced).toEqual([]);
  });

  it("rounds an estimate up to whole half-hours and gives a task with none an hour", () => {
    const a = task({ estimateMin: 40, group: "a" });
    const b = task({ estimateMin: null, group: "b" });
    const r = pack(week({ 0: [free(h(19), h(23))] }), [a, b], [], { now: before });
    // The break after 90 minutes counts across tasks.
    expect(spans(r.blocks)).toEqual(["19:00-20:00", "20:00-20:30", "21:00-21:30"]);
    expect(r.blocks.map((x) => x.taskId)).toEqual([a.id, b.id, b.id]);
  });

  it("leaves a half-hour break after 90 minutes in a row", () => {
    const a = task({ estimateMin: 120, group: "a" });
    const b = task({ estimateMin: 60, group: "b" });
    const r = pack(week({ 0: [free(h(18), h(23))] }), [a, b], [], { now: before });
    // 90 min of a, the break, then a's last half-hour, then b.
    expect(spans(r.blocks)).toEqual(["18:00-19:30", "20:00-20:30", "20:30-21:30"]);
    expect(r.blocks.map((x) => x.taskId)).toEqual([a.id, a.id, b.id]);
  });

  it("counts a gap in free time as a break", () => {
    const a = task({ estimateMin: 180, group: "a" });
    const r = pack(week({ 0: [free(h(17), h(18)), free(h(19), h(21))] }), [a], [], {
      now: before,
    });
    expect(spans(r.blocks)).toEqual(["17:00-18:00", "19:00-20:30"]);
  });

  it("keeps one game to its daily cap and moves on to the next day", () => {
    const a = task({ estimateMin: 300, group: "gta6" });
    const b = task({ estimateMin: 300, group: "gta6" });
    const days = week({ 0: [free(h(12), h(23))], 1: [free(h(12), h(23))] });
    const r = pack(days, [a, b], [], { now: before });
    const minutes = (day: string) =>
      r.blocks
        .filter((x) => x.day === day)
        .reduce((m, x) => m + (x.endsAt.getTime() - x.startsAt.getTime()) / 60_000, 0);
    expect(minutes(MON)).toBe(180);
    expect(minutes("2026-12-15")).toBe(180);
    expect(r.unplaced.map((u) => [u.taskId, u.minutes, u.reason])).toEqual([[b.id, 240, "room"]]);
  });

  it("goes to the next task when the first reaches its cap, for variety", () => {
    const a = task({ estimateMin: 300, group: "cod", label: "COD MW4", priority: 5 });
    const b = task({ estimateMin: 60, group: "gta6", label: "GTA 6" });
    const r = pack(week({ 0: [free(h(12), h(18))] }), [a, b], [], {
      now: before,
      capPerDayMin: 90,
    });
    expect(r.blocks.map((x) => x.kind)).toEqual(["COD MW4", "GTA 6"]);
  });

  it("turns work hours into hard blocks and plays around them", () => {
    const a = task({ estimateMin: 60 });
    const r = pack(week({ 0: [work(h(9), h(17)), free(h(17), h(19))] }), [a], [], {
      now: before,
    });
    expect(r.blocks.map((x) => [x.kind, clock(x.startsAt), clock(x.endsAt)])).toEqual([
      [WORK_KIND, "09:00", "17:00"],
      ["GTA 6", "17:00", "18:00"],
    ]);
    expect(r.blocks[0]!.taskId).toBeNull();
  });

  it("skips the slots timed busy events take, but not all-day or free events", () => {
    const events: PlannerEvent[] = [
      {
        id: "e1",
        title: "Dentist",
        startsAt: at(MON, h(19)),
        endsAt: at(MON, h(20)),
        allDay: false,
        busy: true,
      },
      {
        id: "e2",
        title: "Holiday",
        startsAt: new Date(`${MON}T00:00:00Z`),
        endsAt: new Date("2026-12-15T00:00:00Z"),
        allDay: true,
        busy: true,
      },
      {
        id: "e3",
        title: "Maybe",
        startsAt: at(MON, h(20)),
        endsAt: at(MON, h(21)),
        allDay: false,
        busy: false,
      },
    ];
    const a = task({ estimateMin: 120 });
    const r = pack(week({ 0: [free(h(18), h(22))] }, events), [a], [], { now: before });
    expect(spans(r.blocks)).toEqual(["18:00-19:00", "20:00-21:00"]);
  });

  it("fills only slots that start after now, and leaves kept blocks' time alone", () => {
    const a = task({ estimateMin: 240 });
    const now = at(MON, h(19) + 10);
    const kept = [{ startsAt: at(MON, h(20)), endsAt: at(MON, h(21)) }];
    const r = pack(week({ 0: [free(h(18), h(23))] }), [a], kept, { now });
    expect(spans(r.blocks)).toEqual(["19:30-20:00", "21:00-22:30"]);
  });

  it("drops a work block that has ended or that a kept block covers", () => {
    const now = at(MON, h(18));
    const days = week({ 0: [work(h(9), h(17))], 1: [work(h(9), h(17))] });
    const kept = [{ startsAt: at("2026-12-15", h(9)), endsAt: at("2026-12-15", h(17)) }];
    expect(pack(days, [], kept, { now }).blocks).toEqual([]);
  });

  it("counts time already spent against the estimate", () => {
    const a = task({ estimateMin: 120, spentMin: 90 });
    const r = pack(week({ 0: [free(h(19), h(23))] }), [a], [], { now: before });
    expect(spans(r.blocks)).toEqual(["19:00-19:30"]);
    const done = task({ estimateMin: 60, spentMin: 60 });
    expect(pack(week({ 0: [free(h(19), h(23))] }), [done], [], { now: before }).blocks).toEqual([]);
  });

  it("puts a task due this week first, and only before its due date", () => {
    const big = task({ estimateMin: 60, priority: 9, group: "a" });
    const due = task({ estimateMin: 60, group: "b", dueAt: at("2026-12-15", h(20)) });
    const days = week({ 0: [free(h(19), h(20))], 1: [free(h(19), h(21))] });
    const r = pack(days, [big, due], [], { now: before });
    expect(r.blocks.map((x) => [x.day, x.taskId])).toEqual([
      [MON, due.id],
      ["2026-12-15", big.id],
    ]);
  });

  it("says when a task does not fit before its due date", () => {
    const due = task({ estimateMin: 120, dueAt: at(MON, h(20)) });
    const r = pack(week({ 0: [free(h(19), h(23))] }), [due], [], { now: before });
    expect(spans(r.blocks)).toEqual(["19:00-20:00"]);
    expect(r.unplaced).toEqual([
      { taskId: due.id, title: due.title, minutes: 60, dueAt: due.dueAt, reason: "due" },
    ]);
  });

  it("still plans an overdue task, first", () => {
    const late = task({ estimateMin: 30, group: "a", dueAt: at(MON, h(1)) });
    const other = task({ estimateMin: 30, group: "b", priority: 9 });
    const now = at(MON, h(12));
    const r = pack(week({ 0: [free(h(19), h(23))] }), [other, late], [], { now });
    expect(r.blocks.map((x) => x.taskId)).toEqual([late.id, other.id]);
  });

  it("plans by real time across a clock change", () => {
    // 2027-03-28: Paris goes from 02:00 to 03:00. A free night 00:00-05:00 is four real hours.
    const a = task({ estimateMin: 600, group: "a" });
    const days = week({ 6: [free(0, h(5))] }, [], "2027-03-22");
    const r = pack(days, [a], [], { now: before, capPerDayMin: 600, breakAfterMin: 600 });
    const total = r.blocks.reduce((m, b) => m + (b.endsAt.getTime() - b.startsAt.getTime()), 0);
    expect(total / 60_000).toBe(240);
  });
});

describe("pack, tuned (3.4.1)", () => {
  const evening = () =>
    week({ 0: [free(h(17), h(23))], 1: [free(h(17), h(23))], 2: [free(h(17), h(23))] });

  it("takes a longer break when asked", () => {
    const a = task({ estimateMin: 180 });
    const r = pack(week({ 0: [free(h(17), h(23))] }), [a], [], { now: before, breakMin: 60 });
    expect(spans(r.blocks)).toEqual(["17:00-18:30", "19:30-21:00"]);
  });

  it("stops a day at its most minutes of tasks", () => {
    const a = task({ estimateMin: 120, group: "a" });
    const b = task({ estimateMin: 120, group: "b" });
    const r = pack(evening(), [a, b], [], { now: before, maxPerDayMin: 120 });
    expect(r.blocks.filter((x) => x.day === MON).map((x) => x.taskId)).toEqual([a.id, a.id]);
    expect(spans(r.blocks.filter((x) => x.day === MON))).toEqual(["17:00-18:30", "19:00-19:30"]);
  });

  it("has no game cap when it is turned off", () => {
    const a = task({ estimateMin: 300 });
    const r = pack(week({ 0: [free(h(12), h(23))] }), [a], [], {
      now: before,
      capPerDayMin: null,
      breakAfterMin: 1440,
    });
    expect(spans(r.blocks)).toEqual(["12:00-17:00"]);
  });

  it("starts a block only where it can last the shortest block", () => {
    // 17:00-18:00 and 19:00-19:30 free: a 60-minute minimum leaves 19:00 empty.
    const a = task({ estimateMin: 120 });
    const r = pack(week({ 0: [free(h(17), h(18)), free(h(19), h(19) + 30)] }), [a], [], {
      now: before,
      minBlockMin: 60,
    });
    expect(spans(r.blocks)).toEqual(["17:00-18:00"]);
    // The last bit of a task may be shorter.
    const b = task({ estimateMin: 30 });
    expect(
      spans(
        pack(week({ 0: [free(h(17), h(18))] }), [b], [], { now: before, minBlockMin: 60 }).blocks,
      ),
    ).toEqual(["17:00-17:30"]);
  });

  it("spreads each task over the days with room instead of finishing one first", () => {
    const a = task({ estimateMin: 180, group: "a", priority: 5 });
    const b = task({ estimateMin: 90, group: "b" });
    const focus = pack(evening(), [a, b], [], { now: before });
    expect(focus.blocks.filter((x) => x.day === MON).map((x) => x.taskId)).toEqual([
      a.id,
      a.id,
      b.id,
    ]);
    const spread = pack(evening(), [a, b], [], { now: before, mode: "spread" });
    // a: 180 min over 3 days, an hour a day; b: 90 over 3, the shortest block a day.
    const perDay = (day: string, id: string) =>
      spread.blocks
        .filter((x) => x.day === day && x.taskId === id)
        .reduce((m, x) => m + (x.endsAt.getTime() - x.startsAt.getTime()) / 60_000, 0);
    for (const day of [MON, "2026-12-15", "2026-12-16"]) {
      expect(perDay(day, a.id)).toBe(60);
      expect(perDay(day, b.id)).toBe(30);
    }
  });

  it("spreads a pinned task over the days it can use", () => {
    const weekend = task({ estimateMin: 240, weekdays: [5, 6] });
    const days = week({
      5: [free(h(10), h(23))],
      6: [free(h(10), h(23))],
      0: [free(h(10), h(23))],
    });
    const r = pack(days, [weekend], [], { now: before, mode: "spread" });
    expect(r.unplaced).toEqual([]);
    expect(new Set(r.blocks.map((b) => b.day))).toEqual(new Set(["2026-12-19", "2026-12-20"]));
  });

  it("keeps a pinned task to its days and hours", () => {
    const late = task({ estimateMin: 60, group: "a", priority: 9, fromMin: h(21) });
    const tuesday = task({ estimateMin: 60, group: "b", priority: 8, weekdays: [1] });
    const r = pack(evening(), [late, tuesday], [], { now: before });
    const placed = (id: string) =>
      r.blocks.filter((x) => x.taskId === id).map((x) => `${x.day} ${clock(x.startsAt)}`);
    expect(placed(late.id)).toEqual([`${MON} 21:00`]);
    expect(placed(tuesday.id)).toEqual(["2026-12-15 17:00"]);
    // A pin that never fits leaves the task unplaced.
    const never = task({ estimateMin: 60, fromMin: h(6), toMin: h(8) });
    expect(pack(evening(), [never], [], { now: before }).unplaced[0]?.taskId).toBe(never.id);
  });
});

describe("taskOrder", () => {
  it("orders due tasks first, then priority, due date and age", () => {
    const until = at("2026-12-21", 0);
    const old = task({ priority: 1, createdAt: new Date(2020, 0, 1) });
    const young = task({ priority: 1, createdAt: new Date(2026, 0, 1) });
    const high = task({ priority: 3 });
    const dueLater = task({
      priority: 1,
      dueAt: at("2027-02-01", 0),
      createdAt: new Date(2026, 5, 1),
    });
    const dueSoon = task({ dueAt: at("2026-12-16", 0) });
    const dueSooner = task({ dueAt: at("2026-12-15", 0) });
    expect(
      taskOrder([old, young, high, dueLater, dueSoon, dueSooner], until).map((t) => t.id),
    ).toEqual([dueSooner.id, dueSoon.id, high.id, dueLater.id, old.id, young.id]);
  });
});
