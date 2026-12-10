import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  PLAN_LIMITS,
  decide,
  nextNight,
  pace,
  type DecideInput,
  type UsageSnapshot,
} from "./governor";
import { MODELS, ROUTES } from "./routing";

const DAY_MS_FOR_TESTS = 24 * HOUR_MS;

const now = new Date(2026, 11, 7, 18, 0, 0); // a Monday, 18:00 local
const reading = (
  o: Partial<UsageSnapshot> & { resetsInDays?: number } = {},
  at = now,
): UsageSnapshot => ({
  fiveHourPct: 10,
  fiveHourResetsAt: new Date(at.getTime() + 2 * HOUR_MS),
  weekPct: 20,
  weekResetsAt: new Date(at.getTime() + (o.resetsInDays ?? 3.5) * DAY_MS_FOR_TESTS),
  readAt: new Date(at.getTime() - 10 * 60_000),
  ...o,
});
const input = (
  job: string,
  o: Partial<DecideInput> & { r?: UsageSnapshot | null } = {},
): DecideInput => ({
  route: ROUTES[job]!,
  pace: pace(o.r === undefined ? reading({}, o.now ?? now) : o.r, o.now ?? now),
  now: o.now ?? now,
  approved: false,
  spentPct: { interactive: 0, scheduled: 0 },
  estimatePct: null,
  geminiAvailable: true,
  ...o,
});

describe("pace", () => {
  it("matches the plan's examples", () => {
    // Resets in 4 days: 43% of the week passed, 55% used is 12 points ahead, so Lean.
    const lean = pace(reading({ weekPct: 55, resetsInDays: 4 }), now);
    expect(Math.round(lean.passedPct!)).toBe(43);
    expect(Math.round(lean.ahead!)).toBe(12);
    expect(lean.mode).toBe("lean");
    // Resets in 2 days: 71% passed, so 55% is behind pace and Normal.
    expect(pace(reading({ weekPct: 55, resetsInDays: 2 }), now).mode).toBe("normal");
  });

  it("pauses far ahead of pace, and at 85% of the week whatever the pace", () => {
    expect(pace(reading({ weekPct: 70, resetsInDays: 4 }), now).mode).toBe("paused");
    expect(pace(reading({ weekPct: 86, resetsInDays: 0.1 }), now).mode).toBe("paused");
  });

  it("counts a window that reset since the reading as empty", () => {
    const old = reading({
      weekPct: 90,
      weekResetsAt: new Date(now.getTime() - HOUR_MS),
      fiveHourPct: 95,
      fiveHourResetsAt: new Date(now.getTime() - HOUR_MS),
    });
    const p = pace(old, now);
    expect(p.weekPct).toBe(0);
    expect(p.fiveHourPct).toBe(0);
    expect(p.weekResetsAt!.getTime()).toBe(now.getTime() - HOUR_MS + 7 * DAY_MS_FOR_TESTS);
    expect(p.mode).toBe("normal");
  });

  it("is stale with no reading or an old one", () => {
    expect(pace(null, now).stale).toBe(true);
    expect(pace(reading({ readAt: new Date(now.getTime() - 7 * HOUR_MS) }), now).stale).toBe(true);
    expect(pace(reading(), now).stale).toBe(false);
  });
});

describe("decide", () => {
  it("runs the routing table as written in normal mode", () => {
    const d = decide(input("ping"));
    expect(d).toMatchObject({
      action: "run",
      mode: "normal",
      route: { model: MODELS.haiku, effort: "low" },
    });
    expect(decide(input("nightly_plan"))).toMatchObject({
      action: "run",
      route: { model: MODELS.sonnet, effort: "high" },
    });
  });

  it("takes the lean column in lean mode", () => {
    const r = reading({ weekPct: 55, resetsInDays: 4 });
    expect(decide(input("nightly_plan", { r }))).toMatchObject({
      action: "run",
      mode: "lean",
      route: { model: MODELS.sonnet, effort: "medium" },
    });
    expect(decide(input("session_debrief", { r })).action).toBe("rules");
  });

  it("moves answers to Gemini and the planner to rules when Claude is paused", () => {
    const r = reading({ weekPct: 88, resetsInDays: 1 });
    expect(decide(input("ask", { r }))).toMatchObject({
      action: "run",
      route: { provider: "gemini" },
    });
    expect(decide(input("ask", { r, geminiAvailable: false })).action).toBe("rules");
    expect(decide(input("nightly_plan", { r })).action).toBe("rules");
    expect(decide(input("weekly_review", { r, approved: true })).action).toBe("wait");
  });

  it("pauses a share that Questline has used up", () => {
    const d = decide(input("ask", { spentPct: { interactive: 5, scheduled: 0 } }));
    expect(d).toMatchObject({ action: "run", mode: "paused", route: { provider: "gemini" } });
    expect(
      decide(input("nightly_plan", { spentPct: { interactive: 5, scheduled: 0 } })).action,
    ).toBe("run");
  });

  it("starts nothing above 80% of the 5-hour window, except answers on their lean route", () => {
    const r = reading({ fiveHourPct: 85 });
    const plan = decide(input("nightly_plan", { r }));
    expect(plan).toMatchObject({ action: "wait", until: r.fiveHourResetsAt });
    expect(decide(input("ai_comment", { r }))).toMatchObject({
      action: "run",
      route: { model: MODELS.haiku },
    });
    const full = reading({ fiveHourPct: 100 });
    expect(decide(input("ai_comment", { r: full }))).toMatchObject({
      action: "wait",
      until: full.fiveHourResetsAt,
    });
  });

  it("holds jobs heavier than Haiku when the reading is stale; Haiku refreshes it", () => {
    const r = reading({ readAt: new Date(now.getTime() - 8 * HOUR_MS) });
    expect(decide(input("nightly_plan", { r })).action).toBe("wait");
    expect(decide(input("ping", { r })).action).toBe("run");
    expect(decide(input("ping", { r: null })).action).toBe("run");
  });

  it("asks before Opus until measured, before costly jobs, and always for the master walkthrough", () => {
    const night = new Date(2026, 11, 8, 3, 30);
    expect(decide(input("weekly_review", { now: night })).action).toBe("ask");
    expect(decide(input("weekly_review", { now: night, estimatePct: 2 })).action).toBe("run");
    expect(decide(input("nightly_plan", { estimatePct: 4 })).action).toBe("ask");
    expect(decide(input("nightly_plan", { estimatePct: 4, approved: true })).action).toBe("run");
    expect(decide(input("master_walkthrough", { now: night, estimatePct: 1 })).action).toBe("ask");
    expect(decide(input("master_walkthrough", { now: night, approved: true })).action).toBe("run");
  });

  it("runs approved heavy jobs only at night", () => {
    const d = decide(input("weekly_review", { approved: true }));
    expect(d).toMatchObject({ action: "wait", until: new Date(2026, 11, 8, 3, 0) });
  });

  it("never routes to a model outside the pinned three", () => {
    const pinned = new Set<string>(Object.values(MODELS));
    for (const r of Object.values(ROUTES))
      for (const route of [r.normal, r.lean, r.paused])
        if (route.provider === "claude") expect(pinned.has(route.model)).toBe(true);
  });
});

describe("decide with Gemini first", () => {
  const g = { preferGemini: true };

  it("sends every job to Gemini at its normal effort, whatever Claude's windows say", () => {
    expect(decide(input("ping", g))).toMatchObject({
      action: "run",
      route: { provider: "gemini", effort: "low" },
    });
    expect(decide(input("nightly_plan", g))).toMatchObject({
      action: "run",
      route: { provider: "gemini", effort: "high" },
    });
    // Claude paused for the week and its 5-hour window full: Gemini still runs.
    const r = reading({ weekPct: 95, fiveHourPct: 100, resetsInDays: 1 });
    expect(decide(input("nightly_plan", { ...g, r }))).toMatchObject({
      action: "run",
      route: { provider: "gemini" },
    });
    expect(
      decide(input("ai_comment", { ...g, spentPct: { interactive: 9, scheduled: 0 } })).action,
    ).toBe("run");
  });

  it("still asks where the job always asks, and keeps heavy jobs at night", () => {
    expect(decide(input("master_walkthrough", g)).action).toBe("ask");
    const night = new Date(2026, 11, 8, 3, 30);
    expect(decide(input("master_walkthrough", { ...g, approved: true, now: night }))).toMatchObject(
      {
        action: "run",
        route: { provider: "gemini", effort: "high" },
      },
    );
    // Opus jobs do not ask on Gemini: they do not cost Claude usage.
    expect(decide(input("weekly_review", { ...g, now: night })).action).toBe("run");
    expect(decide(input("weekly_review", g))).toMatchObject({
      action: "wait",
      until: new Date(2026, 11, 8, 3, 0),
    });
  });

  it("uses the Claude table when Gemini is paused or not set up", () => {
    expect(decide(input("nightly_plan", { ...g, geminiAvailable: false }))).toMatchObject({
      action: "run",
      route: { provider: "claude", model: MODELS.sonnet },
    });
    expect(decide(input("nightly_plan", { geminiAvailable: true }))).toMatchObject({
      route: { provider: "claude" },
    });
  });
});

describe("decide for a translation lane (pinned provider)", () => {
  const lean = reading({ weekPct: 55, resetsInDays: 4 });

  it("keeps a Gemini lane on Gemini, and makes it wait rather than go to Claude", () => {
    expect(decide(input("translate", { pin: "gemini" }))).toMatchObject({
      action: "run",
      route: { provider: "gemini", effort: "low" },
      note: "Gemini lane",
    });
    // Like Gemini first today: Claude's lean mode does not stop it.
    expect(decide(input("translate", { pin: "gemini", r: lean })).action).toBe("run");
    expect(decide(input("translate", { pin: "gemini", geminiAvailable: false }))).toMatchObject({
      action: "wait",
      until: null,
    });
    expect(decide(input("translate", { pin: "gemini", jobOff: true })).action).toBe("rules");
  });

  it("keeps a Claude lane on Claude under every Claude rule, even with Gemini first", () => {
    const c = { pin: "claude" as const, preferGemini: true };
    expect(decide(input("translate", c))).toMatchObject({
      action: "run",
      route: { provider: "claude", model: MODELS.haiku, effort: "low" },
    });
    // Lean: translate's route waits. The 5-hour ceiling and a spent share stop it too.
    expect(decide(input("translate", { ...c, r: lean })).action).toBe("wait");
    const full = reading({ fiveHourPct: 90 });
    expect(decide(input("translate", { ...c, r: full }))).toMatchObject({
      action: "wait",
      until: full.fiveHourResetsAt,
    });
    expect(
      decide(input("translate", { ...c, spentPct: { interactive: 0, scheduled: 15 } })).action,
    ).toBe("wait");
    // Claude off in settings: the lane waits; it does not move to Gemini or skip the batch.
    expect(decide(input("translate", { ...c, claudeOff: true }))).toMatchObject({
      action: "wait",
      note: "Claude lane: Claude is off in settings",
    });
    // A route that would go to Gemini in this mode waits instead.
    expect(
      decide(input("ai_comment", { pin: "claude", r: reading({ weekPct: 90 }) })),
    ).toMatchObject({ action: "wait" });
  });
});

describe("nextNight", () => {
  it("is null inside the window and the next 03:00 outside it", () => {
    expect(nextNight(new Date(2026, 11, 8, 4, 0))).toBeNull();
    expect(nextNight(new Date(2026, 11, 8, 1, 0))).toEqual(new Date(2026, 11, 8, 3, 0));
    expect(nextNight(new Date(2026, 11, 8, 9, 0))).toEqual(new Date(2026, 11, 9, 3, 0));
  });
});

describe("the owner's limits (4.3)", () => {
  it("are the plan's by default", () => {
    const r = reading({ weekPct: 55, resetsInDays: 4 });
    expect(pace(r, now)).toEqual(pace(r, now, PLAN_LIMITS));
  });

  it("move the pace's mode", () => {
    // 20% used with 3.5 days left: 30 points behind pace.
    expect(pace(reading(), now, { ...PLAN_LIMITS, pauseWeekPct: 20 }).mode).toBe("paused");
    const ahead = reading({ weekPct: 46, resetsInDays: 4 }); // 3 points ahead
    expect(pace(ahead, now).mode).toBe("normal");
    expect(pace(ahead, now, { ...PLAN_LIMITS, leanAhead: 2 }).mode).toBe("lean");
    expect(pace(ahead, now, { ...PLAN_LIMITS, leanAhead: 0, pauseAhead: 2 }).mode).toBe("paused");
  });

  it("cap the budget shares, the 5-hour window and the ask threshold", () => {
    const limits = { ...PLAN_LIMITS, scheduledPct: 2, fiveHourCeiling: 50, askAbovePct: 1 };
    expect(
      decide(input("nightly_plan", { limits, spentPct: { interactive: 0, scheduled: 2 } })),
    ).toMatchObject({ action: "rules", mode: "paused" });
    expect(
      decide(input("nightly_plan", { limits, r: reading({ fiveHourPct: 60 }) })),
    ).toMatchObject({ action: "wait" });
    expect(decide(input("nightly_plan", { r: reading({ fiveHourPct: 60 }) })).action).toBe("run");
    expect(decide(input("nightly_plan", { limits, estimatePct: 1.5 })).action).toBe("ask");
    expect(decide(input("nightly_plan", { estimatePct: 1.5 })).action).toBe("run");
  });
});
