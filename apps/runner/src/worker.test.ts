import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILT_JOBS,
  DEFAULT_AI_SETTINGS,
  EMPTY_AI_STATUS,
  mergeAiStatus,
  type AiSettings,
  type AiStatus,
  type UsageSnapshot,
} from "@questline/ai";
import {
  emptyResult,
  type Provider,
  type ProviderRequest,
  type ProviderResult,
  type RateLimits,
} from "./provider";
import type { QueuedRun, RunPatch, Store } from "./store";
import { agyPaths, localExecutor, prepareWorkdir, type ExecRequest } from "./exec";
import { JOBS } from "./jobs";
import { MAX_ATTEMPTS, drain, tick, type WorkerDeps } from "./worker";

const now = new Date(2026, 11, 7, 18, 0);
const H = 3_600_000;

type Row = QueuedRun & RunPatch & { notBefore: Date | null };

/** The Store contract in memory, so the worker can be tested without Postgres. */
function memoryStore(reading: UsageSnapshot | null) {
  const rows = new Map<string, Row>();
  const readings: RateLimits[] = [];
  const settings: AiSettings = structuredClone(DEFAULT_AI_SETTINGS);
  let status: AiStatus = structuredClone(EMPTY_AI_STATUS);
  const store: Store = {
    aiSettings: async () => settings,
    recordStatus: async (patch) => void (status = mergeAiStatus(status, patch)),
    latestUsage: async () => reading,
    recordUsage: async (l) => void readings.push(l),
    candidates: async (at) =>
      [...rows.values()].filter(
        (r) => r.outcome === "QUEUED" && (!r.notBefore || r.notBefore <= at),
      ),
    update: async (id, patch) => void Object.assign(rows.get(id)!, patch),
    claim: async (id, patch) => {
      const r = rows.get(id)!;
      if (r.outcome !== "QUEUED") return false;
      Object.assign(r, patch, { outcome: "RUNNING" });
      return true;
    },
    spentPct: async () => ({ interactive: 0, scheduled: 0 }),
    estimatePct: async () => null,
    failInterrupted: async () => 0,
  };
  const add = (job: string, o: Partial<Row> = {}) => {
    const id = `run${rows.size + 1}`;
    rows.set(id, {
      id,
      job,
      input: {},
      approvedAt: null,
      lighter: false,
      attempts: 0,
      outcome: "QUEUED",
      notBefore: null,
      ...o,
    });
    return rows.get(id)!;
  };
  return { store, rows, readings, add, settings, status: () => status };
}

const fresh: UsageSnapshot = {
  fiveHourPct: 10,
  fiveHourResetsAt: new Date(now.getTime() + 2 * H),
  weekPct: 20,
  weekResetsAt: new Date(now.getTime() + 84 * H),
  readAt: new Date(now.getTime() - 60_000),
};
const limits: RateLimits = {
  fiveHourPct: 12,
  fiveHourResetsAt: fresh.fiveHourResetsAt,
  weekPct: 21,
  weekResetsAt: fresh.weekResetsAt,
  rejectedUntil: null,
};
const okResult = (): ProviderResult => ({
  ...emptyResult(),
  ok: true,
  sessionId: "s1",
  structured: { displayName: "Owner", openTasks: 2, firstOpenTask: "x", note: "both answered" },
  inputTokens: 10,
  outputTokens: 20,
  costUsd: 0.001,
  numTurns: 3,
  toolCalls: 2,
  durationMs: 1500,
  limits,
});

let workdir: string;
beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "ql-runner-"));
  await prepareWorkdir(workdir);
});
afterEach(() => rm(workdir, { recursive: true, force: true }));

const geminiDir = () => join(workdir, "agy-home", ".gemini");
const setup = (reading: UsageSnapshot | null, claude: Provider, gemini: Provider | null = null) => {
  const mem = memoryStore(reading);
  const deps: WorkerDeps = {
    store: mem.store,
    executor: localExecutor({ providers: { claude, gemini }, workdir, geminiDir: geminiDir() }),
    geminiAvailable: gemini !== null,
    mcp: { url: "http://127.0.0.1:3801/mcp", token: "qlt_secret" },
    now: () => now,
  };
  return { ...mem, deps };
};

describe("tick", () => {
  it("runs a queued ping, tags the MCP calls with the run, and fills the ledger", async () => {
    let seen: { req: ProviderRequest; config: any; mode: number } | null = null;
    const { deps, add, readings } = setup(fresh, async (req) => {
      seen = {
        req,
        config: JSON.parse(await readFile(req.mcpConfigPath!, "utf8")),
        mode: (await stat(req.mcpConfigPath!)).mode & 0o777,
      };
      return okResult();
    });
    const run = add("ping");
    expect(await tick(deps)).toBe("ran");

    expect(seen!.req).toMatchObject({ model: "claude-haiku-5-5", effort: "low", cwd: workdir });
    expect(seen!.req.prompt).toContain("get_profile");
    expect(seen!.config.mcpServers.questline.headers).toEqual({
      Authorization: "Bearer qlt_secret",
      "X-Questline-Run": run.id,
    });
    expect(seen!.mode).toBe(0o600);
    expect(await readdir(workdir)).toEqual(["CLAUDE.md"]); // the token file is gone

    expect(run).toMatchObject({
      outcome: "OK",
      provider: "claude",
      model: "claude-haiku-5-5",
      mode: "normal",
      attempts: 1,
      startedAt: now,
      finishedAt: now,
      weekPctBefore: 20,
      weekPctAfter: 21,
      fiveHourPctBefore: 10,
      fiveHourPctAfter: 12,
      inputTokens: 10,
      costUsdEstimate: 0.001,
      toolCalls: 2,
      sessionRef: "s1",
      result: { displayName: "Owner", openTasks: 2 },
      error: null,
    });
    expect(readings).toEqual([limits]);
    expect(await tick(deps)).toBe("idle");
  });

  it("queues a rate-limited run again for the reset, then gives up", async () => {
    const until = new Date(now.getTime() + 2 * H);
    const { deps, add } = setup(fresh, async () => ({
      ...emptyResult("limit"),
      rateLimited: true,
      limits: { ...limits, fiveHourPct: 100, rejectedUntil: until },
    }));
    const run = add("ping");
    await tick(deps);
    expect(run).toMatchObject({ outcome: "QUEUED", notBefore: until, attempts: 1 });

    run.notBefore = null;
    run.attempts = MAX_ATTEMPTS - 1;
    await tick(deps);
    expect(run).toMatchObject({ outcome: "FAILED", attempts: MAX_ATTEMPTS });
  });

  it("skips to rules when Claude is paused, without calling the AI", async () => {
    let called = false;
    const { deps, add } = setup({ ...fresh, weekPct: 90 }, async () => {
      called = true;
      return okResult();
    });
    const run = add("ping");
    expect(await tick(deps)).toBe("idle");
    expect(called).toBe(false);
    expect(run).toMatchObject({ outcome: "SKIPPED_BY_GOVERNOR", provider: "none", mode: "paused" });
  });

  it("fails unknown jobs and runs that throw, and still removes the token file", async () => {
    const { deps, add } = setup(fresh, async () => {
      throw new Error("spawn claude ENOENT");
    });
    const unknown = add("weekly_review");
    const ping = add("ping");
    await tick(deps);
    expect(unknown).toMatchObject({ outcome: "FAILED", error: expect.stringContaining("no job") });
    expect(ping).toMatchObject({ outcome: "FAILED", error: "spawn claude ENOENT" });
    expect(await readdir(workdir)).toEqual(["CLAUDE.md"]);
  });

  it("does not start a job without its MCP token", async () => {
    const { deps, add } = setup(fresh, async () => okResult());
    deps.mcp = null;
    const run = add("ping");
    await tick(deps);
    expect(run).toMatchObject({
      outcome: "FAILED",
      error: expect.stringContaining("RUNNER_MCP_TOKEN"),
    });
  });
});

describe("tick with Gemini first", () => {
  const geminiSetup = (gemini: Provider, claude: Provider = async () => okResult()) => {
    const s = setup(fresh, claude, gemini);
    s.deps.preferGemini = true;
    return { ...s, paths: agyPaths(geminiDir()) };
  };
  const read = async (p: string) => JSON.parse(await readFile(p, "utf8"));
  const put = async (p: string, text: string) => {
    await mkdir(join(p, ".."), { recursive: true });
    await writeFile(p, text);
  };

  it("sets up agy for the run (server, grants, gate) and undoes it, keeping the owner's settings", async () => {
    let seen: {
      req: ProviderRequest;
      mcp: any;
      settings: any;
      hooks: any;
      modes: number[];
    } | null = null;
    const { deps, add, paths } = geminiSetup(async (req) => {
      seen = {
        req,
        mcp: await read(paths.mcpConfig),
        settings: await read(paths.settings),
        hooks: await read(paths.hooks),
        modes: await Promise.all(
          [paths.mcpConfig, paths.settings, paths.hooks].map(
            async (p) => (await stat(p)).mode & 0o777,
          ),
        ),
      };
      return { ...okResult(), limits: null };
    });
    const mine = {
      mcp: { mcpServers: { mine: { serverUrl: "x" } } },
      settings: { trustedWorkspaces: ["/opt/questline"], permissions: { allow: ["command(ls)"] } },
      hooks: { "my-hook": { PreToolUse: [] } },
    };
    await put(paths.mcpConfig, JSON.stringify(mine.mcp));
    await put(paths.settings, JSON.stringify(mine.settings));
    await put(paths.hooks, JSON.stringify(mine.hooks));

    const run = add("ping");
    expect(await tick(deps)).toBe("ran");
    expect(seen!.req).toMatchObject({ model: null, effort: "low", mcpConfigPath: null });
    expect(seen!.req.prompt).toMatch(/^# Questline agent/);
    expect(seen!.req.prompt).toContain("get_profile");
    expect(seen!.modes).toEqual([0o600, 0o600, 0o600]);
    expect(seen!.mcp.mcpServers).toEqual({
      mine: { serverUrl: "x" },
      questline: {
        disabled: false,
        serverUrl: "http://127.0.0.1:3801/mcp",
        headers: { Authorization: "Bearer qlt_secret", "X-Questline-Run": run.id },
      },
    });
    expect(seen!.settings).toEqual({
      trustedWorkspaces: ["/opt/questline"],
      permissions: {
        allow: ["command(ls)", "mcp(questline/get_profile)", "mcp(questline/list_tasks)"],
      },
    });
    expect(seen!.hooks["my-hook"]).toEqual({ PreToolUse: [] });
    const gate = seen!.hooks["questline-gate"].PreToolUse[0];
    expect(gate.matcher).toBe("*");
    expect(gate.hooks[0].command).toContain("agy-gate.cjs' 'get_profile,list_tasks' ");

    // Afterwards the files hold exactly what the owner had.
    expect(await read(paths.mcpConfig)).toEqual(mine.mcp);
    expect(await read(paths.settings)).toEqual(mine.settings);
    expect(await read(paths.hooks)).toEqual(mine.hooks);
    expect(run).toMatchObject({ outcome: "OK", provider: "gemini", model: "agy-default" });
  });

  it("accepts the empty files agy creates on its first start, and leaves no grants behind", async () => {
    let servers: unknown = null;
    const { deps, add, paths } = geminiSetup(async () => {
      servers = (await read(paths.mcpConfig)).mcpServers;
      return okResult();
    });
    await put(paths.mcpConfig, "");
    await put(paths.settings, JSON.stringify({ trustedWorkspaces: [] }));
    const run = add("ping");
    await tick(deps);
    expect(Object.keys(servers as object)).toEqual(["questline"]);
    expect(run).toMatchObject({ outcome: "OK", provider: "gemini" });
    expect(await read(paths.settings)).toEqual({ trustedWorkspaces: [] });
    expect(await read(paths.hooks)).toEqual({});
  });

  it("sets Gemini aside after a failure and sends the run to Claude", async () => {
    let claudeCalls = 0;
    const { deps, add } = geminiSetup(
      async () => ({ ...emptyResult("authentication failed or timed out"), failure: "auth" }),
      async () => {
        claudeCalls++;
        return okResult();
      },
    );
    const run = add("ping");
    await tick(deps);
    expect(run).toMatchObject({ outcome: "QUEUED", provider: "gemini", attempts: 1 });
    expect(run.note).toContain("not signed in");
    expect(deps.state!.geminiPausedUntil).toEqual(new Date(now.getTime() + 6 * H));

    await tick(deps);
    expect(claudeCalls).toBe(1);
    expect(run).toMatchObject({ outcome: "OK", provider: "claude", attempts: 2 });
  });

  it("records each provider's sign-in from its runs (4.2)", async () => {
    const { deps, add, status } = geminiSetup(
      async () => ({ ...emptyResult("authentication failed or timed out"), failure: "auth" }),
      async () => okResult(),
    );
    add("ping");
    await tick(deps);
    await tick(deps);
    expect(status().gemini).toMatchObject({
      signedIn: false,
      lastFailAt: now.toISOString(),
      lastError: "authentication failed or timed out",
      pausedUntil: new Date(now.getTime() + 6 * H).toISOString(),
    });
    expect(status().claude).toMatchObject({ signedIn: true, lastOkAt: now.toISOString() });
    expect(status().seenAt).toBe(now.toISOString());
  });

  it("keeps a turned-off Gemini out, and sends Claude's jobs to it when Claude is off (4.2)", async () => {
    let geminiCalls = 0;
    const { deps, add, settings } = geminiSetup(
      async () => {
        geminiCalls++;
        return { ...okResult(), limits: null };
      },
      async () => okResult(),
    );
    settings.providers.gemini = false;
    const a = add("ping");
    await tick(deps);
    expect(geminiCalls).toBe(0);
    expect(a).toMatchObject({ outcome: "OK", provider: "claude" });

    settings.providers = { claude: false, gemini: true };
    const b = add("ping");
    await tick(deps);
    expect(geminiCalls).toBe(1);
    expect(b).toMatchObject({ outcome: "OK", provider: "gemini" });

    settings.providers = { claude: false, gemini: false };
    const c = add("ping");
    await tick(deps);
    expect(c).toMatchObject({ outcome: "SKIPPED_BY_GOVERNOR", provider: "none" });
    expect(c.note).toContain("Claude is off in settings");
  });
});

describe("tick with the owner's job settings (4.2)", () => {
  it("runs a job on the chosen model and effort", async () => {
    let seen: ProviderRequest | null = null;
    const { deps, add, settings } = setup(fresh, async (req) => {
      seen = req;
      return okResult();
    });
    settings.jobs.ping = { off: false, model: "sonnet", effort: "medium" };
    const run = add("ping");
    await tick(deps);
    expect(seen!).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });
    expect(run).toMatchObject({ outcome: "OK", model: "claude-sonnet-5-5", effort: "medium" });
  });

  it("skips a job turned off without calling the AI", async () => {
    let called = false;
    const { deps, add, settings } = setup(fresh, async () => {
      called = true;
      return okResult();
    });
    settings.jobs.ping = { off: true, model: null, effort: null };
    const run = add("ping");
    expect(await tick(deps)).toBe("idle");
    expect(called).toBe(false);
    expect(run).toMatchObject({ outcome: "SKIPPED_BY_GOVERNOR", note: "turned off in settings" });
  });

  it("says nothing of sign-in when a run never reached the AI", async () => {
    const { deps, add, status } = setup(fresh, async () => okResult());
    deps.mcp = null;
    const run = add("ping");
    await tick(deps);
    expect(run.outcome).toBe("FAILED");
    expect(status().claude).toEqual(EMPTY_AI_STATUS.claude);
  });
});

describe("tick with the owner's limits and approvals (4.3)", () => {
  it("pauses Claude at the owner's stricter share of the week", async () => {
    let called = false;
    const { deps, add, settings } = setup(fresh, async () => {
      called = true;
      return okResult();
    });
    settings.usage = { ...settings.usage, pauseWeekPct: 15 };
    const run = add("ping");
    expect(await tick(deps)).toBe("idle");
    expect(called).toBe(false);
    expect(run).toMatchObject({ outcome: "SKIPPED_BY_GOVERNOR", mode: "paused" });
  });

  it("skips Claude once a budget share set to 0% is reached", async () => {
    const { deps, add, settings } = setup(fresh, async () => okResult());
    settings.usage = { ...settings.usage, interactivePct: 0 };
    const run = add("ping");
    await tick(deps);
    expect(run.outcome).toBe("SKIPPED_BY_GOVERNOR");
    expect(run.note).toContain("interactive share of the week is set to 0%");
  });

  it("asks first for a job the owner marked, and runs it once approved", async () => {
    const { deps, add, settings } = setup(fresh, async () => okResult());
    settings.askFirst = ["ping"];
    const run = add("ping");
    expect(await tick(deps)).toBe("idle");
    expect(run.outcome).toBe("AWAITING_APPROVAL");
    Object.assign(run, { outcome: "QUEUED", approvedAt: now });
    expect(await tick(deps)).toBe("ran");
    expect(run.outcome).toBe("OK");
  });

  it("runs a run approved on the cheaper option on the job's lean route", async () => {
    let seen: ProviderRequest | null = null;
    const { deps, add } = setup(fresh, async (req) => {
      seen = req;
      return okResult();
    });
    const run = add("nightly_plan", {
      input: { day: "2026-12-07" },
      approvedAt: now,
      lighter: true,
    });
    await tick(deps);
    expect(seen!).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });
    expect(run).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });
  });
});

describe("translation lanes (5.6.2)", () => {
  /** A provider whose runs wait until the test lets each one end. */
  const held = (result: () => ProviderResult) => {
    const calls: ProviderRequest[] = [];
    const ends: (() => void)[] = [];
    const provider: Provider = (req) =>
      new Promise((resolve) => {
        calls.push(req);
        ends.push(() => resolve(result()));
      });
    /** Waits until `n` runs in all have reached the provider, then ends those going on. */
    const endAll = async (n: number) => {
      await waitFor(() => calls.length >= n);
      ends.splice(0).forEach((e) => e());
    };
    return { provider, calls, endAll };
  };
  const waitFor = async (cond: () => boolean) => {
    for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(cond()).toBe(true);
  };
  const ok = () => ({ ...okResult(), structured: { translations: [] }, limits: null });
  const laneRun = (add: ReturnType<typeof memoryStore>["add"], name: string) =>
    add("translate", {
      input: {
        lang: "fr",
        packId: "p",
        game: "atmons",
        entries: [{ key: `k-${name}`, text: "Hello" }],
        lane: { name, provider: name.split("-")[0] },
      },
    });
  const lanes = ["gemini-1", "gemini-2", "claude-1", "claude-2"];

  it("starts one run per lane side by side, each on its own provider, even with Gemini first", async () => {
    const gemini = held(ok);
    const claude = held(ok);
    const { deps, add } = setup(fresh, claude.provider, gemini.provider);
    deps.preferGemini = true;
    deps.parallel = true;
    const log: string[] = [];
    deps.log = (m) => log.push(m);
    const runs = lanes.map((l) => laneRun(add, l));
    const other = add("ping");

    // The lanes start in the background; the one other job runs in the foreground beside them.
    const ticked = tick(deps);
    await waitFor(() => gemini.calls.length === 2 && claude.calls.length === 2);
    expect(claude.calls.map((c) => c.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5"]);
    expect(runs.map((r) => [r.outcome, r.provider])).toEqual([
      ["RUNNING", "gemini"],
      ["RUNNING", "gemini"],
      ["RUNNING", "claude"],
      ["RUNNING", "claude"],
    ]);
    // The lane is the runner's: it is not in the prompt. Log lines name it.
    // The two Claude lanes start side by side, so either may be the first call.
    const prompts = claude.calls.map((c) => c.prompt);
    expect(prompts.some((p) => p.includes("k-claude-1"))).toBe(true);
    expect(prompts.some((p) => p.includes('"lane"'))).toBe(false);
    expect(log.some((l) => l.startsWith(`${runs[2]!.id} translate [claude-1]: run (`))).toBe(true);

    // The ping (Gemini first, with an MCP server) waits for agy until the Gemini lanes end.
    expect(other.outcome).toBe("RUNNING");
    await new Promise((r) => setTimeout(r, 50));
    expect(gemini.calls).toHaveLength(2);
    await gemini.endAll(2);
    await gemini.endAll(3);
    expect(await ticked).toBe("ran");
    expect(other).toMatchObject({ outcome: "OK", provider: "gemini" });
    await claude.endAll(2);
    await drain(deps);
    expect(runs.every((r) => r.outcome === "OK")).toBe(true);
    expect(log.some((l) => l === `${runs[3]!.id} translate [claude-2]: ok`)).toBe(true);
    expect(deps.state!.running!.size).toBe(0);
  });

  it("runs one at a time per lane", async () => {
    const claude = held(ok);
    const { deps, add } = setup(fresh, claude.provider);
    deps.parallel = true;
    const first = laneRun(add, "claude-1");
    const second = laneRun(add, "claude-1");
    expect(await tick(deps)).toBe("started");
    expect(await tick(deps)).toBe("idle");
    expect([first.outcome, second.outcome]).toEqual(["RUNNING", "QUEUED"]);
    await claude.endAll(1);
    await drain(deps);
    expect(await tick(deps)).toBe("started");
    expect(second.outcome).toBe("RUNNING");
    await claude.endAll(2);
    await drain(deps);
  });

  it("sets Gemini's lanes aside after a Gemini failure while the Claude lanes go on", async () => {
    const gemini = held(() => ({ ...emptyResult("RESOURCE_EXHAUSTED: quota"), failure: "quota" }));
    const claude = held(ok);
    const { deps, add } = setup(fresh, claude.provider, gemini.provider);
    deps.parallel = true;
    const g1 = laneRun(add, "gemini-1");
    const c1 = laneRun(add, "claude-1");
    expect(await tick(deps)).toBe("started");
    await gemini.endAll(1);
    await waitFor(() => g1.outcome === "QUEUED");

    // The Gemini lane's run waits for Gemini; it does not go to Claude.
    const until = new Date(now.getTime() + H);
    expect(deps.state!.geminiPausedUntil).toEqual(until);
    expect(g1).toMatchObject({ outcome: "QUEUED", notBefore: until, attempts: 1 });
    expect(g1.note).toContain("this lane waits for it");

    // Next batches: Gemini's lane waits, Claude's runs.
    await claude.endAll(1);
    await drain(deps);
    const g2 = laneRun(add, "gemini-2");
    const c2 = laneRun(add, "claude-2");
    expect(await tick(deps)).toBe("started");
    expect(g2).toMatchObject({ outcome: "QUEUED", notBefore: until });
    expect(g2.note).toContain("Gemini is set aside");
    expect(c2.outcome).toBe("RUNNING");
    await claude.endAll(2);
    await drain(deps);
    expect(gemini.calls).toHaveLength(1);
    expect(c1.outcome).toBe("OK");
    expect(c2.outcome).toBe("OK");
  });

  it("sets Claude's lanes aside at a plan limit while the Gemini lanes go on", async () => {
    const reset = new Date(now.getTime() + 2 * H);
    const claude = held(() => ({
      ...emptyResult("limit"),
      rateLimited: true,
      limits: { ...limits, rejectedUntil: reset },
    }));
    const gemini = held(ok);
    const { deps, add } = setup(fresh, claude.provider, gemini.provider);
    deps.parallel = true;
    laneRun(add, "claude-1");
    await tick(deps);
    await claude.endAll(1);
    await drain(deps);
    expect(deps.state!.claudePausedUntil).toEqual(reset);

    const c2 = laneRun(add, "claude-2");
    const g1 = laneRun(add, "gemini-1");
    await tick(deps);
    expect(c2).toMatchObject({ outcome: "QUEUED", notBefore: reset });
    expect(g1).toMatchObject({ outcome: "RUNNING", provider: "gemini" });
    await gemini.endAll(1);
    await drain(deps);
    expect(g1.outcome).toBe("OK");
  });

  it("counts Claude lane runs going on against the budget share", async () => {
    const claude = held(ok);
    const { deps, add, store, settings } = setup(fresh, claude.provider);
    deps.parallel = true;
    // Each translation measured at 2.5% of the week; the owner's scheduled share is 2%.
    store.estimatePct = async () => 2.5;
    settings.usage = { ...settings.usage, scheduledPct: 2 };
    const c1 = laneRun(add, "claude-1");
    const c2 = laneRun(add, "claude-2");
    await tick(deps);
    expect(c1.outcome).toBe("RUNNING");
    // Nothing in the ledger yet, but the run going on counts: the share is used, so the lane waits.
    expect(c2.outcome).toBe("QUEUED");
    expect(c2.note).toContain("scheduled share");
    await claude.endAll(1);
    await drain(deps);
  });
});

describe("agy's files with several Gemini runs at once", () => {
  const read = async (p: string) => JSON.parse(await readFile(p, "utf8"));
  const req = (runId: string, mcp = false): ExecRequest => ({
    runId,
    provider: "gemini",
    model: null,
    effort: "low",
    prompt: "x",
    schema: null,
    mcpTools: mcp ? ["get_profile"] : [],
    builtinTools: [],
    maxTurns: 3,
    maxBudgetUsd: 0.5,
    timeoutMs: 60_000,
    mcp: mcp ? { url: "http://127.0.0.1:3801/mcp", token: "qlt_secret" } : null,
  });

  it("shares one setup between runs without tools, keeps the gate until the last ends, and keeps an MCP run apart", async () => {
    const paths = agyPaths(geminiDir());
    const ends = new Map<string, () => void>();
    const seen: { run: string; gate: boolean; mcp: boolean }[] = [];
    const gemini: Provider = async (r) => {
      const hooks = await read(paths.hooks);
      const mcp = await read(paths.mcpConfig).catch(() => ({}));
      seen.push({
        run: r.runId,
        gate: !!hooks["questline-gate"],
        mcp: !!mcp.mcpServers?.questline,
      });
      await new Promise<void>((resolve) => ends.set(r.runId, resolve));
      return { ...okResult(), limits: null };
    };
    const exec = localExecutor({
      providers: { claude: async () => okResult(), gemini },
      workdir,
      geminiDir: geminiDir(),
    });
    const settle = () => new Promise((r) => setTimeout(r, 30));

    const a = exec(req("a"));
    await settle();
    const b = exec(req("b"));
    await settle();
    const withMcp = exec(req("m", true));
    await settle();
    // a and b share agy; the MCP run waits, and holds back any new run that would share.
    const c = exec(req("c"));
    await settle();
    // a and b start together: either may reach agy first.
    const inOrder = <T extends { run: string }>(list: T[]) => [
      ...list.slice(0, 2).sort((x, y) => x.run.localeCompare(y.run)),
      ...list.slice(2),
    ];
    expect(inOrder(seen).map((s) => s.run)).toEqual(["a", "b"]);

    ends.get("a")!();
    await a;
    // b still runs: the gate is still there.
    expect((await read(paths.hooks))["questline-gate"]).toBeTruthy();
    ends.get("b")!();
    await b;
    // The next run starts once agy's files are rewritten: wait for it rather than a fixed time,
    // which a slow CI machine can miss.
    const started = (run: string) =>
      vi.waitFor(() => expect(ends.has(run)).toBe(true), { timeout: 2000, interval: 10 });
    await started("m");
    expect(inOrder(seen).map((s) => s.run)).toEqual(["a", "b", "m"]);
    ends.get("m")!();
    await withMcp;
    await started("c");
    ends.get("c")!();
    await c;

    expect(inOrder(seen)).toEqual([
      { run: "a", gate: true, mcp: false },
      { run: "b", gate: true, mcp: false },
      { run: "m", gate: true, mcp: true },
      { run: "c", gate: true, mcp: false },
    ]);
    // All undone at the end.
    expect((await read(paths.hooks))["questline-gate"]).toBeUndefined();
    expect((await read(paths.mcpConfig)).mcpServers?.questline).toBeUndefined();
  });
});

describe("jobs on the settings page", () => {
  it("are the jobs the runner can run", () => {
    expect([...BUILT_JOBS].sort()).toEqual(Object.keys(JOBS).sort());
  });
});
