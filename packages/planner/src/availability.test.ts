import { describe, expect, it } from "vitest";
import {
  cellsToWindows,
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
        { startMin: h(20), endMin: h(22), kind: "free" },
        { startMin: h(19), endMin: h(20), kind: "free" },
        { startMin: h(9), endMin: h(17), kind: "work" },
        { startMin: h(17), endMin: h(18), kind: "free" },
      ]),
    ).toEqual([
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(17), endMin: h(18), kind: "free" },
      { startMin: h(19), endMin: h(22), kind: "free" },
    ]);
  });

  it("refuses overlaps, times off the half hour, empty windows and unknown kinds", () => {
    const bad = [
      [
        { startMin: h(9), endMin: h(12), kind: "work" },
        { startMin: h(11), endMin: h(13), kind: "free" },
      ],
      [{ startMin: 15, endMin: h(1), kind: "free" }],
      [{ startMin: h(1), endMin: h(1), kind: "free" }],
      [{ startMin: 0, endMin: h(25), kind: "free" }],
      [{ startMin: 0, endMin: h(1), kind: "play" }],
    ] as const;
    for (const w of bad) {
      expect(() => normalizeWindows(w as never)).toThrow(WindowError);
    }
  });

  it("goes to grid cells and back", () => {
    const windows = normalizeWindows([
      { startMin: 0, endMin: h(1), kind: "free" },
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(19), endMin: h(24), kind: "free" },
    ]);
    const cells = windowsToCells(windows);
    expect(cells).toHaveLength(48);
    expect(cells.filter((c) => c === "work")).toHaveLength(16);
    expect(cellsToWindows(cells)).toEqual(windows);
  });

  it("keeps the template as seven days", () => {
    const rules: Rule[] = [
      { weekday: 0, startMin: h(19), endMin: h(23), kind: "free" },
      { weekday: 6, startMin: h(10), endMin: h(12), kind: "free" },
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
  const rules: Rule[] = [
    ...[0, 1, 2, 3, 4].flatMap((weekday): Rule[] => [
      { weekday, startMin: h(9), endMin: h(17), kind: "work" },
      { weekday, startMin: h(19), endMin: h(23), kind: "free" },
    ]),
    { weekday: 5, startMin: h(14), endMin: h(18), kind: "free" },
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
    expect(monday.windows[1]!.startsAt.toISOString()).toBe("2026-12-14T18:00:00.000Z");
    expect([monday.freeMin, monday.openMin, monday.workMin]).toEqual([240, 240, 480]);
    expect(days[6]!.windows).toEqual([]);
  });

  it("lets an exception replace a day, or clear it", () => {
    const days = week(
      [],
      [
        { day: "2026-12-15", windows: [], note: "Late shift" },
        { day: "2026-12-20", windows: [{ startMin: h(10), endMin: h(16), kind: "free" }] },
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
      rules: [{ weekday: 6, startMin: 0, endMin: h(24), kind: "free" }],
      exceptions: [],
      events: [],
    });
    expect(sunday!.freeMin).toBe(23 * 60);
  });
});
