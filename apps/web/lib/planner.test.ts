import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { FeedError } from "@questline/planner/fetch";
import { planFeedFor, rotatePlanFeed, removePlanFeed } from "./planfeed";
import {
  addFeed,
  clearDay,
  getTemplate,
  listFeeds,
  maskLink,
  plannerState,
  refreshFeeds,
  removeFeed,
  saveDay,
  saveTemplate,
  setZone,
  type Fetcher,
} from "./planner";

const h = (n: number) => n * 60;

describe("calendar links", () => {
  it("never shows the secret part", () => {
    const link =
      "https://calendar.google.com/calendar/ical/me%40gmail.com/private-0123456789abcdef/basic.ics";
    expect(maskLink(link)).toBe("calendar.google.com/….ics");
    expect(maskLink(link)).not.toContain("private");
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("planner inputs against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures
  let a: string;
  let b: string;
  const tag = `plan-${Date.now()}`;
  const now = new Date("2026-12-09T12:00:00Z");

  const ics = (events: string[]) =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Work", ...events, "END:VCALENDAR"].join(
      "\r\n",
    );
  const ev = (uid: string, start: string, end: string, extra: string[] = []) => [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${uid}`,
    ...extra,
    "END:VEVENT",
  ];
  let served = ics([]);
  const stub: Fetcher = async () => served;
  const failing: Fetcher = async () => {
    throw new FeedError("The calendar answered 500.");
  };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    await setZone(db, a, "Europe/Paris");
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.planFeed.deleteMany({ where: { accountId: id } });
      await admin.fixedEvent.deleteMany({ where: { accountId: id } });
      await admin.calendarFeed.deleteMany({ where: { accountId: id } });
      await admin.availabilityDay.deleteMany({ where: { accountId: id } });
      await admin.availabilityRule.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("serves the plan only to the holder of the link, and a new link revokes the old", async () => {
    const day = await admin.dayPlan.create({ data: { accountId: a, day: new Date("2026-12-10") } });
    await admin.block.create({
      data: {
        dayPlanId: day.id,
        startsAt: new Date("2026-12-10T18:00:00Z"),
        endsAt: new Date("2026-12-10T19:00:00Z"),
        kind: "CS2",
        goal: "Smokes",
      },
    });
    const t1 = await rotatePlanFeed(db, a);
    expect(await planFeedFor(db, t1, now)).toContain("SUMMARY:CS2");
    expect(await planFeedFor(db, "nope-nope-nope-nope-nope")).toBeNull();
    const t2 = await rotatePlanFeed(db, a);
    expect(await planFeedFor(db, t1, now)).toBeNull();
    expect(await planFeedFor(db, t2, now)).toContain("SUMMARY:CS2");
    await removePlanFeed(db, a);
    expect(await planFeedFor(db, t2, now)).toBeNull();
    await admin.dayPlan.deleteMany({ where: { accountId: a } });
  });

  it("keeps the template, and shows another account none of it", async () => {
    const days = Array.from(
      { length: 7 },
      () => [] as { startMin: number; endMin: number; kind: "busy" | "work" }[],
    );
    days[0] = [
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(19), endMin: h(21), kind: "busy" },
      { startMin: h(21), endMin: h(23), kind: "busy" },
    ];
    await saveTemplate(db, a, days);
    const saved = await getTemplate(db, a);
    expect(saved[0]).toEqual([
      { startMin: h(9), endMin: h(17), kind: "work" },
      { startMin: h(19), endMin: h(23), kind: "busy" },
    ]);
    expect((await getTemplate(db, b)).flat()).toEqual([]);
  });

  it("replaces the template whole on each save", async () => {
    const days = Array.from(
      { length: 7 },
      () => [] as { startMin: number; endMin: number; kind: "busy" | "work" }[],
    );
    // Monday and Tuesday free 19:00 to 23:00 only: the rest is painted unavailable.
    const evening = [
      { startMin: 0, endMin: h(19), kind: "busy" as const },
      { startMin: h(23), endMin: h(24), kind: "busy" as const },
    ];
    days[0] = evening;
    days[1] = evening;
    await saveTemplate(db, a, days);
    const saved = await getTemplate(db, a);
    expect(saved[0]).toEqual(evening);
    expect(saved[1]).toHaveLength(2);
  });

  it("adds a calendar only once it reads, and keeps its events", async () => {
    served = "<html>Sign in</html>";
    expect(await addFeed(db, a, { url: "https://example.com/a.ics" }, stub, now)).toEqual({
      error: "This is not an iCalendar file.",
    });
    expect(await addFeed(db, a, { url: "ftp://example.com/a.ics" }, stub, now)).toMatchObject({
      error: expect.any(String),
    });

    served = ics([
      // Monday 14 December, 19:30 to 20:30 Paris: an hour out of the 19:00 to 23:00 window.
      ...ev("dinner", "20261214T183000Z", "20261214T193000Z"),
      ...ev("holiday", "20261215", "20261216", []).map((l) =>
        l.startsWith("DTSTART")
          ? "DTSTART;VALUE=DATE:20261215"
          : l.startsWith("DTEND")
            ? "DTEND;VALUE=DATE:20261216"
            : l,
      ),
      // Too far back: not kept.
      ...ev("old", "20261001T180000Z", "20261001T190000Z"),
    ]);
    const added = await addFeed(db, a, { url: "webcal://example.com/a.ics" }, stub, now);
    expect(added).toMatchObject({
      feed: { name: "Work", eventCount: 2, lastError: null, link: "example.com/….ics" },
    });
    expect(await addFeed(db, a, { url: "https://example.com/a.ics" }, stub, now)).toEqual({
      error: "This calendar is already added.",
    });
    expect(await listFeeds(db, b)).toEqual([]);
  });

  it("shows the week with what events leave free", async () => {
    const state = await plannerState(db, a, "2026-12-16", now);
    expect(state.start).toBe("2026-12-14");
    expect(state.tz).toBe("Europe/Paris");
    const [monday, tuesday] = state.days;
    expect(monday).toMatchObject({ freeMin: 240, openMin: 180 });
    expect(monday!.events.map((e) => e.title)).toEqual(["dinner"]);
    expect(tuesday!.events.map((e) => [e.title, e.allDay])).toEqual([["holiday", true]]);
    expect(tuesday!.openMin).toBe(240);
    expect((await plannerState(db, b, "2026-12-16", now)).days.flatMap((d) => d.events)).toEqual(
      [],
    );
  });

  it("lets a date replace the template, then go back to it", async () => {
    await saveDay(
      db,
      a,
      "2026-12-14",
      [{ startMin: 0, endMin: h(24), kind: "busy" }],
      "Late shift",
    );
    let monday = (await plannerState(db, a, "2026-12-14", now)).days[0]!;
    expect(monday).toMatchObject({ changed: true, note: "Late shift", freeMin: 0 });
    // A date with nothing painted is free in the play hours (10:00 to 23:00 by default).
    await saveDay(db, a, "2026-12-14", [], null);
    monday = (await plannerState(db, a, "2026-12-14", now)).days[0]!;
    expect(monday.freeMin).toBe(h(13));
    expect(await clearDay(db, b, "2026-12-14")).toBe(false);
    expect(await clearDay(db, a, "2026-12-14")).toBe(true);
    monday = (await plannerState(db, a, "2026-12-14", now)).days[0]!;
    expect(monday).toMatchObject({ changed: false, freeMin: 240 });
  });

  it("swaps events on refresh, and keeps them when a read fails", async () => {
    served = ics([...ev("call", "20261214T190000Z", "20261214T200000Z")]);
    expect(await refreshFeeds(db, a, {}, stub, now)).toBe(1);
    let [feed] = await listFeeds(db, a);
    expect(feed).toMatchObject({ eventCount: 1, lastError: null });

    const later = new Date(now.getTime() + 2 * 3_600_000);
    expect(await refreshFeeds(db, a, { stale: true }, failing, now)).toBe(0);
    expect(await refreshFeeds(db, a, { stale: true }, failing, later)).toBe(1);
    [feed] = await listFeeds(db, a);
    expect(feed).toMatchObject({ eventCount: 1, lastError: "The calendar answered 500." });
    const monday = (await plannerState(db, a, "2026-12-14", now)).days[0]!;
    expect(monday.events.map((e) => e.title)).toEqual(["call"]);
  });

  it("removes a calendar with its events, for its own account only", async () => {
    const [feed] = await listFeeds(db, a);
    expect(await removeFeed(db, b, feed!.id)).toBe(false);
    expect(await removeFeed(db, a, feed!.id)).toBe(true);
    expect(await admin.fixedEvent.count({ where: { accountId: a } })).toBe(0);
  });
});

describe("tuning and pins input", () => {
  it("takes whole settings on the half-hour grid", async () => {
    const { DEFAULT_SETTINGS, settingsInput } = await import("./planner");
    expect(settingsInput.safeParse(DEFAULT_SETTINGS).success).toBe(true);
    expect(settingsInput.safeParse({ ...DEFAULT_SETTINGS, breakMin: 45 }).success).toBe(false);
    expect(settingsInput.safeParse({ ...DEFAULT_SETTINGS, extra: 1 }).success).toBe(false);
    const { playDays: _, ...partial } = DEFAULT_SETTINGS;
    expect(settingsInput.safeParse(partial).success).toBe(false);
  });

  it("checks a task's pins", async () => {
    const { updateTaskInput } = await import("./tasks");
    expect(updateTaskInput.safeParse({ planWeekdays: [5, 6], planFromMin: h(18) }).success).toBe(
      true,
    );
    expect(updateTaskInput.safeParse({ planWeekdays: [7] }).success).toBe(false);
    expect(updateTaskInput.safeParse({ planWeekdays: [1, 1] }).success).toBe(false);
    expect(updateTaskInput.safeParse({ planFromMin: h(20), planToMin: h(18) }).success).toBe(false);
    expect(updateTaskInput.safeParse({ planFromMin: 15 }).success).toBe(false);
  });
});
