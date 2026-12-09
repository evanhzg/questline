import { describe, expect, it } from "vitest";
import { HOUR_MS, PLAN_LIMITS, decide, pace, spentShares, type DecideInput } from "./governor";
import { MODELS, ROUTES } from "./routing";
import {
  AiSettingsError,
  type AiSettingsChange,
  DEFAULT_AI_SETTINGS,
  EMPTY_AI_STATUS,
  JOB_INFO,
  BUILT_JOBS,
  STATUS_ERROR_MAX,
  USAGE_BOUNDS,
  applyJobSetting,
  changeAiSettings,
  lighterRoute,
  routeFor,
  routeLabel,
  mergeAiStatus,
  readAiSettings,
  readAiStatus,
  runStatus,
  runnerQuiet,
  signInState,
} from "./settings";

const now = new Date(2026, 11, 7, 18, 0, 0);
const input = (job: string, o: Partial<DecideInput> = {}): DecideInput => ({
  route: ROUTES[job]!,
  pace: pace(
    {
      fiveHourPct: 10,
      fiveHourResetsAt: new Date(now.getTime() + 2 * HOUR_MS),
      weekPct: 20,
      weekResetsAt: new Date(now.getTime() + 84 * HOUR_MS),
      readAt: new Date(now.getTime() - 60_000),
    },
    now,
  ),
  now,
  approved: false,
  spentPct: { interactive: 0, scheduled: 0 },
  estimatePct: null,
  geminiAvailable: true,
  ...o,
});

describe("readAiSettings", () => {
  it("gives the defaults for nothing or junk", () => {
    expect(readAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
    expect(readAiSettings([])).toEqual(DEFAULT_AI_SETTINGS);
    expect(readAiSettings({ providers: { claude: "no" }, jobs: 3 })).toEqual(DEFAULT_AI_SETTINGS);
  });

  it("keeps good fields and drops bad job settings one by one", () => {
    const s = readAiSettings({
      providers: { gemini: false },
      jobs: {
        nightly_plan: { model: "opus", effort: "medium" },
        ping: { off: true },
        nope: { off: true },
        ask: { model: "fable" },
        research: { model: "sonnet" },
        coach_chat: { effort: "max" },
        quick_add: { off: false },
      },
    });
    expect(s.providers).toEqual({ claude: true, gemini: false });
    expect(s.jobs).toEqual({
      nightly_plan: { off: false, model: "opus", effort: "medium" },
      ping: { off: true, model: null, effort: null },
    });
  });
});

describe("changeAiSettings", () => {
  it("changes only what it names, and drops a job back on the table", () => {
    let s = changeAiSettings(DEFAULT_AI_SETTINGS, { jobs: { nightly_plan: { model: "opus" } } });
    s = changeAiSettings(s, { jobs: { nightly_plan: { effort: "medium" } } });
    expect(s.jobs.nightly_plan).toEqual({ off: false, model: "opus", effort: "medium" });
    s = changeAiSettings(s, { providers: { claude: false } });
    expect(s.providers).toEqual({ claude: false, gemini: true });
    expect(s.jobs.nightly_plan?.model).toBe("opus");
    s = changeAiSettings(s, { jobs: { nightly_plan: null } });
    expect(s.jobs).toEqual({});
    s = changeAiSettings(s, { jobs: { ping: { off: true } } });
    s = changeAiSettings(s, { jobs: { ping: { off: false } } });
    expect(s.jobs).toEqual({});
  });

  it("refuses unknown jobs, other models and efforts, and a model on a Gemini job", () => {
    const bad: AiSettingsChange[] = [
      { jobs: { nope: { off: true } } },
      { jobs: { ping: { model: "fable" as never } } },
      { jobs: { ping: { effort: "max" as never } } },
      { jobs: { research: { model: "opus" as const } } },
    ];
    for (const c of bad)
      expect(() => changeAiSettings(DEFAULT_AI_SETTINGS, c)).toThrow(AiSettingsError);
    expect(
      changeAiSettings(DEFAULT_AI_SETTINGS, { jobs: { research: { effort: "low" } } }).jobs,
    ).toEqual({ research: { off: false, model: null, effort: "low" } });
  });
});

describe("applyJobSetting", () => {
  it("keeps the table with no setting", () => {
    expect(applyJobSetting(ROUTES.nightly_plan!, undefined)).toBe(ROUTES.nightly_plan);
    expect(applyJobSetting(ROUTES.nightly_plan!, { off: true, model: null, effort: null })).toBe(
      ROUTES.nightly_plan,
    );
  });

  it("puts the chosen model and effort on the normal route", () => {
    const r = applyJobSetting(ROUTES.nightly_plan!, { off: false, model: "opus", effort: "xhigh" });
    expect(r.normal).toEqual({ provider: "claude", model: MODELS.opus, effort: "xhigh" });
    // A heavier choice leaves lean as the table has it.
    expect(r.lean).toEqual(ROUTES.nightly_plan!.lean);
    expect(r.paused).toEqual(ROUTES.nightly_plan!.paused);
  });

  it("never lets lean or paused be heavier than a lighter choice", () => {
    const r = applyJobSetting(ROUTES.coach_chat!, { off: false, model: "haiku", effort: "low" });
    expect(r.normal).toEqual({ provider: "claude", model: MODELS.haiku, effort: "low" });
    expect(r.lean).toEqual({ provider: "claude", model: MODELS.haiku, effort: "low" });
    expect(r.paused).toEqual({ provider: "gemini", effort: "low" });
    const w = applyJobSetting(ROUTES.weekly_review!, { off: false, model: "sonnet", effort: null });
    expect(w.lean).toEqual({ provider: "claude", model: MODELS.sonnet, effort: "high" });
    expect(w.paused).toEqual({ provider: "wait" });
  });

  it("changes a Gemini job's effort", () => {
    const r = applyJobSetting(ROUTES.research!, { off: false, model: null, effort: "high" });
    expect(r.normal).toEqual({ provider: "gemini", effort: "high" });
    expect(r.lean).toEqual({ provider: "gemini", effort: "medium" });
  });

  it("is what the governor runs, and Gemini takes the chosen effort", () => {
    const route = applyJobSetting(ROUTES.nightly_plan!, {
      off: false,
      model: "haiku",
      effort: "medium",
    });
    expect(decide(input("nightly_plan", { route }))).toMatchObject({
      action: "run",
      route: { provider: "claude", model: MODELS.haiku, effort: "medium" },
    });
    expect(decide(input("nightly_plan", { route, preferGemini: true }))).toMatchObject({
      action: "run",
      route: { provider: "gemini", effort: "medium" },
    });
  });
});

describe("decide with the owner's switches", () => {
  it("skips a job turned off, whatever else holds", () => {
    expect(decide(input("ping", { jobOff: true }))).toMatchObject({
      action: "rules",
      note: "turned off in settings",
    });
    expect(decide(input("master_walkthrough", { jobOff: true, preferGemini: true })).action).toBe(
      "rules",
    );
  });

  it("sends Claude's jobs to Gemini with Claude off, keeping asks and the night", () => {
    expect(decide(input("nightly_plan", { claudeOff: true }))).toMatchObject({
      action: "run",
      route: { provider: "gemini", effort: "high" },
      note: "Claude is off in settings: Gemini",
    });
    expect(decide(input("master_walkthrough", { claudeOff: true })).action).toBe("ask");
    expect(decide(input("weekly_review", { claudeOff: true })).action).toBe("wait");
  });

  it("falls to rules with Claude off and Gemini off or missing", () => {
    expect(decide(input("ping", { claudeOff: true, geminiAvailable: false }))).toMatchObject({
      action: "rules",
    });
  });
});

describe("usage limits (4.3)", () => {
  it("defaults to the plan's limits and no extra asks", () => {
    expect(DEFAULT_AI_SETTINGS.usage).toEqual(PLAN_LIMITS);
    expect(DEFAULT_AI_SETTINGS.askFirst).toEqual([]);
    for (const [k, b] of Object.entries(USAGE_BOUNDS))
      expect(b.max).toBe(PLAN_LIMITS[k as keyof typeof PLAN_LIMITS]);
  });

  it("reads stricter limits, keeps the plan's for looser or junk ones, and drops unknown jobs", () => {
    const s = readAiSettings({
      usage: {
        scheduledPct: 10,
        interactivePct: 9,
        pauseWeekPct: "70",
        fiveHourCeiling: 60.04,
        askAbovePct: -1,
      },
      askFirst: ["nightly_plan", "nope", 3, "nightly_plan"],
    });
    expect(s.usage).toEqual({ ...PLAN_LIMITS, scheduledPct: 10, fiveHourCeiling: 60 });
    expect(s.askFirst).toEqual(["nightly_plan"]);
    // Lean never starts after the pause.
    expect(readAiSettings({ usage: { pauseAhead: 2 } }).usage).toMatchObject({
      leanAhead: 2,
      pauseAhead: 2,
    });
  });

  it("changes limits within their bounds and puts them back to the plan's", () => {
    let s = changeAiSettings(DEFAULT_AI_SETTINGS, { usage: { scheduledPct: 8, askAbovePct: 1.5 } });
    expect(s.usage).toMatchObject({ scheduledPct: 8, askAbovePct: 1.5, interactivePct: 5 });
    s = changeAiSettings(s, { usage: { leanAhead: 0, pauseAhead: 3 } });
    expect(s.usage).toMatchObject({ leanAhead: 0, pauseAhead: 3 });
    s = changeAiSettings(s, { usage: null });
    expect(s.usage).toEqual(PLAN_LIMITS);
  });

  it("refuses a looser limit, a negative one, lean after the pause and unknown names", () => {
    const bad: AiSettingsChange[] = [
      { usage: { scheduledPct: 16 } },
      { usage: { pauseWeekPct: 90 } },
      { usage: { askAbovePct: -0.5 } },
      { usage: { fiveHourCeiling: Number.NaN } },
      { usage: { pauseAhead: 4 } },
      { usage: { nope: 1 } as never },
      { askFirst: { nope: true } },
    ];
    for (const c of bad)
      expect(() => changeAiSettings(DEFAULT_AI_SETTINGS, c)).toThrow(AiSettingsError);
  });

  it("marks jobs to ask first, one by one", () => {
    let s = changeAiSettings(DEFAULT_AI_SETTINGS, { askFirst: { ping: true, nightly_plan: true } });
    s = changeAiSettings(s, { askFirst: { ping: false } });
    expect(s.askFirst).toEqual(["nightly_plan"]);
    expect(routeFor(s, "nightly_plan")?.alwaysAsk).toBe(true);
    expect(routeFor(s, "ping")?.alwaysAsk).toBe(false);
    expect(routeFor(DEFAULT_AI_SETTINGS, "master_walkthrough")?.alwaysAsk).toBe(true);
    expect(routeFor(s, "nope")).toBeNull();
    expect(decide(input("nightly_plan", { route: routeFor(s, "nightly_plan")! })).action).toBe(
      "ask",
    );
  });

  it("offers the lean route as the cheaper option when it is a different AI route", () => {
    expect(lighterRoute(ROUTES.nightly_plan!)?.normal).toEqual(ROUTES.nightly_plan!.lean);
    expect(lighterRoute(ROUTES.ping!)).toBeNull(); // lean is the same
    expect(lighterRoute(ROUTES.pack_maintenance!)).toBeNull(); // lean waits
    expect(lighterRoute(ROUTES.master_walkthrough!)?.normal).toEqual({
      provider: "claude",
      model: MODELS.sonnet,
      effort: "high",
    });
    expect(routeLabel(ROUTES.nightly_plan!.lean)).toBe("Sonnet 5.5 at medium");
    expect(routeLabel(ROUTES.research!.normal)).toBe("Gemini at medium");
  });

  it("counts what the runs spent per share", () => {
    expect(
      spentShares([
        { job: "ping", weekPctBefore: 10, weekPctAfter: 10.5 },
        { job: "nightly_plan", weekPctBefore: 11, weekPctAfter: 13 },
        { job: "nightly_plan", weekPctBefore: 14, weekPctAfter: 13 },
        { job: "nope", weekPctBefore: 1, weekPctAfter: 9 },
        { job: "ping", weekPctBefore: null, weekPctAfter: 9 },
      ]),
    ).toEqual({ interactive: 0.5, scheduled: 2 });
  });
});

describe("status", () => {
  it("reads junk as unknown and merges a patch field by field", () => {
    expect(readAiStatus("x")).toEqual(EMPTY_AI_STATUS);
    const s = mergeAiStatus(readAiStatus({ gemini: { installed: true } }), {
      seenAt: now.toISOString(),
      order: "gemini-first",
      claude: runStatus(true, null, null, now),
    });
    expect(s.gemini.installed).toBe(true);
    expect(s.claude).toMatchObject({ signedIn: true, lastOkAt: now.toISOString() });
    expect(readAiStatus(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("marks a provider signed out only on a sign-in failure, and shortens errors", () => {
    const long = "x".repeat(STATUS_ERROR_MAX * 2);
    let s = mergeAiStatus(EMPTY_AI_STATUS, { claude: runStatus(true, null, null, now) });
    s = mergeAiStatus(s, { claude: runStatus(false, "other", long, now) });
    expect(s.claude.signedIn).toBe(true);
    expect(s.claude.lastError).toHaveLength(STATUS_ERROR_MAX);
    s = mergeAiStatus(s, { claude: runStatus(false, "auth", "Not logged in", now) });
    expect(s.claude.signedIn).toBe(false);
  });

  it("says one word per provider, and whether the runner is quiet", () => {
    const st = mergeAiStatus(EMPTY_AI_STATUS, {
      seenAt: new Date(now.getTime() - 60_000).toISOString(),
      gemini: { installed: false },
      claude: { signedIn: true },
    });
    expect(signInState(st, DEFAULT_AI_SETTINGS, "claude")).toBe("signed-in");
    expect(signInState(st, DEFAULT_AI_SETTINGS, "gemini")).toBe("not-installed");
    const off = { ...DEFAULT_AI_SETTINGS, providers: { claude: false, gemini: true } };
    expect(signInState(st, off, "claude")).toBe("off");
    expect(signInState(EMPTY_AI_STATUS, DEFAULT_AI_SETTINGS, "claude")).toBe("unknown");
    expect(runnerQuiet(st, now)).toBe(false);
    expect(runnerQuiet(st, new Date(now.getTime() + HOUR_MS))).toBe(true);
    expect(runnerQuiet(EMPTY_AI_STATUS, now)).toBe(true);
  });
});

describe("job info", () => {
  it("names every routing-table job, and only built jobs are routing-table jobs", () => {
    expect(Object.keys(JOB_INFO).sort()).toEqual(Object.keys(ROUTES).sort());
    for (const j of BUILT_JOBS) expect(ROUTES[j]).toBeDefined();
  });
});
