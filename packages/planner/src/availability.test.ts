import { describe, expect, it } from "vitest";
import {
  cellsToWindows,
  freeWindows,
  normalizeWindows,
  resolveWeek,
  templateDays,
  templateRules,
  windowsToCells,
  WindowError,
  type PlannerEvent,
  type Rule,
} from "./availability";

const PARIS = "Europe/Paris";
const h = (n: number) => n * 60;

describe("windows", () => {
  it("joins touching windows of the same kind and keeps kinds apart", () => {
    expect(
      normalizeWindows([
        { startMin: h(20), endMin: h(22), kind: "busy" },
        { startMin: h(19), endMin: h(20), kind: "busy" },
        { startMin: h(9), endMin: h(17), kind: "work" },
        { startMin: h(17), endMin: h(18), kind: "busy" },
      ]),
    ).toEqual([
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(17), endMin: h(18), kind: "busy" },
      { startMin: h(19), endMin: h(22), kind: "busy" },
    ]);
  });

  it("refuses overlaps, times off the half hour, empty windows and unknown kinds", () => {
    const bad = [
      [
        { startMin: h(9), endMin: h(12), kind: "work" },
        { startMin: h(11), endMin: h(13), kind: "busy" },
      ],
      [{ startMin: 15, endMin: h(1), kind: "busy" }],
      [{ startMin: h(1), endMin: h(1), kind: "busy" }],
      [{ startMin: 0, endMin: h(25), kind: "busy" }],
      [{ startMin: 0, endMin: h(1), kind: "play" }],
    ] as const;
    for (const w of bad) {
      expect(() => normalizeWindows(w as never)).toThrow(WindowError);
    }
  });

  it("goes to grid cells and back", () => {
    const windows = normalizeWindows([
      { startMin: 0, endMin: h(1), kind: "busy" },
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(19), endMin: h(24), kind: "busy" },
    ]);
    const cells = windowsToCells(windows);
    expect(cells).toHaveLength(48);
    expect(cells.filter((c) => c === "work")).toHaveLength(16);
    expect(cellsToWindows(cells)).toEqual(windows);
  });

  it("keeps the template as seven days", () => {
    const rules: Rule[] = [
      { weekday: 0, startMin: h(19), endMin: h(23), kind: "busy" },
      { weekday: 6, startMin: h(10), endMin: h(12), kind: "busy" },
    ];
    const days = templateDays(rules);
    expect(days).toHaveLength(7);
    expect(days[1]).toEqual([]);
    expect(templateRules(days)).toEqual(rules);
    expect(() => templateRules(days.slice(1))).toThrow(WindowError);
  });
});

describe("a week", () => {
  // Monday to Friday: work 09:00 to 17:00, free 19:00 to 23:00. Saturday free 14:00 to 18:00.
  // Sunday is painted busy. What is not free is painted (3.4.1).
  const busy = (weekday: number, from: number, to: number): Rule => ({
    weekday,
    startMin: from,
    endMin: to,
    kind: "busy",
  });
  const rules: Rule[] = [
    ...[0, 1, 2, 3, 4].flatMap((weekday): Rule[] => [
      busy(weekday, 0, h(9)),
      { weekday, startMin: h(9), endMin: h(17), kind: "work" },
      busy(weekday, h(17), h(19)),
      busy(weekday, h(23), h(24)),
    ]),
    busy(5, 0, h(14)),
    busy(5, h(18), h(24)),
    busy(6, 0, h(24)),
  ];
  const event = (
    id: string,
    from: string,
    to: string,
    extra: Partial<PlannerEvent> = {},
  ): PlannerEvent => ({
    id,
    title: id,
    startsAt: new Date(from),
    endsAt: new Date(to),
    allDay: false,
    busy: true,
    ...extra,
  });

  const week = (
    events: PlannerEvent[] = [],
    exceptions = [] as Parameters<typeof resolveWeek>[0]["exceptions"],
  ) => resolveWeek({ start: "2026-12-14", tz: PARIS, rules, exceptions, events });

  it("lays the template on each day, in the account's zone", () => {
    const days = week();
    expect(days.map((d) => d.day)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    const monday = days[0]!;
    const free = monday.windows.filter((w) => w.kind === "free");
    expect(free.map((w) => [w.startMin, w.endMin])).toEqual([[h(19), h(23)]]);
    expect(free[0]!.startsAt.toISOString()).toBe("2026-12-14T18:00:00.000Z");
    expect([monday.freeMin, monday.openMin, monday.workMin]).toEqual([240, 240, 480]);
    expect(days[6]!.windows.map((w) => w.kind)).toEqual(["busy"]);
    expect(days[6]!.freeMin).toBe(0);
  });

  it("lets an exception replace a day, or clear it", () => {
    const days = week(
      [],
      [
        {
          day: "2026-12-15",
          windows: [{ startMin: 0, endMin: h(24), kind: "busy" }],
          note: "Late shift",
        },
        {
          day: "2026-12-20",
          windows: [
            { startMin: 0, endMin: h(10), kind: "busy" },
            { startMin: h(16), endMin: h(24), kind: "busy" },
          ],
        },
      ],
    );
    expect(days[1]).toMatchObject({ changed: true, note: "Late shift", freeMin: 0, workMin: 0 });
    expect(days[6]).toMatchObject({ changed: true, freeMin: 360 });
    expect(days[0]!.changed).toBe(false);
  });

  it("takes busy timed events out of free time, counting overlaps once", () => {
    const days = week([
      event("dinner", "2026-12-14T19:00:00Z", "2026-12-14T20:00:00Z"),
      event("call", "2026-12-14T19:30:00Z", "2026-12-14T20:30:00Z"),
      event("lunch", "2026-12-14T11:00:00Z", "2026-12-14T12:00:00Z"),
    ]);
    const monday = days[0]!;
    // 20:00 to 21:30 Paris inside 19:00 to 23:00: 90 minutes gone.
    expect(monday.openMin).toBe(150);
    expect(monday.windows.find((w) => w.kind === "free")!.busyMin).toBe(90);
    expect(monday.events.map((e) => e.id)).toEqual(["lunch", "dinner", "call"]);
  });

  it("shows all-day and free events without taking time", () => {
    const days = week([
      event("holiday", "2026-12-14T00:00:00Z", "2026-12-16T00:00:00Z", { allDay: true }),
      event("reminder", "2026-12-14T19:00:00Z", "2026-12-14T21:00:00Z", { busy: false }),
    ]);
    expect(days[0]!.events.map((e) => e.id)).toEqual(["holiday", "reminder"]);
    expect(days[1]!.events.map((e) => e.id)).toEqual(["holiday"]);
    expect(days[2]!.events).toEqual([]);
    expect(days[0]!.openMin).toBe(240);
  });

  it("puts an event just after midnight on the next day in the account's zone", () => {
    const days = week([event("late", "2026-12-14T23:30:00Z", "2026-12-15T00:30:00Z")]);
    expect(days[0]!.events).toEqual([]);
    expect(days[1]!.events.map((e) => e.id)).toEqual(["late"]);
  });

  it("counts the real length of a day when the clocks change", () => {
    const [sunday] = resolveWeek({
      start: "2026-03-29",
      tz: PARIS,
      rules: [],
      exceptions: [],
      events: [],
    });
    // Nothing painted: the whole day is free.
    expect(sunday!.freeMin).toBe(23 * 60);
  });

  it("is all free when nothing is painted, within the play hours and days", () => {
    const days = resolveWeek({
      start: "2026-12-14",
      tz: PARIS,
      rules: [{ weekday: 0, startMin: h(9), endMin: h(17), kind: "work" }],
      exceptions: [],
      events: [],
      play: { fromMin: h(10), toMin: h(23), days: [true, true, true, true, true, true, false] },
    });
    const free = (i: number) =>
      days[i]!.windows.filter((w) => w.kind === "free").map((w) => [w.startMin, w.endMin]);
    expect(free(0)).toEqual([[h(17), h(23)]]);
    expect(free(1)).toEqual([[h(10), h(23)]]);
    expect(days[1]!.freeMin).toBe(13 * 60);
    // Sunday is not a play day: nothing free, but the painted work still shows on Monday.
    expect(free(6)).toEqual([]);
    expect(days[0]!.workMin).toBe(480);
  });
});

describe("free windows", () => {
  it("are the unpainted parts of the play hours", () => {
    expect(
      freeWindows(
        [
          { startMin: h(12), endMin: h(13), kind: "busy" },
          { startMin: h(9), endMin: h(11), kind: "work" },
        ],
        h(10),
        h(23),
      ),
    ).toEqual([
      { startMin: h(11), endMin: h(12) },
      { startMin: h(13), endMin: h(23) },
    ]);
    expect(freeWindows([], 0, h(24))).toEqual([{ startMin: 0, endMin: h(24) }]);
    expect(freeWindows([{ startMin: 0, endMin: h(24), kind: "busy" }], h(10), h(23))).toEqual([]);
  });
});
