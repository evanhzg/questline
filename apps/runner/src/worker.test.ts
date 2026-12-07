import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { UsageSnapshot } from "@questline/ai";
import {
  emptyResult,
  type Provider,
  type ProviderRequest,
  type ProviderResult,
  type RateLimits,
} from "./provider";
import type { QueuedRun, RunPatch, Store } from "./store";
import { MAX_ATTEMPTS, prepareWorkdir, tick, type WorkerDeps } from "./worker";

const now = new Date(2026, 11, 7, 18, 0);
const H = 3_600_000;

type Row = QueuedRun & RunPatch & { notBefore: Date | null };

/** The Store contract in memory, so the worker can be tested without Postgres. */
function memoryStore(reading: UsageSnapshot | null) {
  const rows = new Map<string, Row>();
  const readings: RateLimits[] = [];
  const store: Store = {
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
      attempts: 0,
      outcome: "QUEUED",
      notBefore: null,
      ...o,
    });
    return rows.get(id)!;
  };
  return { store, rows, readings, add };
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

const setup = (reading: UsageSnapshot | null, claude: Provider) => {
  const mem = memoryStore(reading);
  const deps: WorkerDeps = {
    store: mem.store,
    providers: { claude, gemini: null },
    workdir,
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
    const unknown = add("nightly_plan");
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
    const s = setup(fresh, claude);
    const agyMcpConfig = join(workdir, "agy-home", ".gemini", "config", "mcp_config.json");
    s.deps.providers.gemini = gemini;
    s.deps.preferGemini = true;
    s.deps.agyMcpConfig = agyMcpConfig;
    return { ...s, agyMcpConfig };
  };

  it("runs on Gemini with the house rules, tags MCP calls in agy's config, then removes the entry", async () => {
    let seen: { req: ProviderRequest; config: any; mode: number } | null = null;
    const { deps, add, agyMcpConfig } = geminiSetup(async (req) => {
      seen = {
        req,
        config: JSON.parse(await readFile(agyMcpConfig, "utf8")),
        mode: (await stat(agyMcpConfig)).mode & 0o777,
      };
      return { ...okResult(), limits: null };
    });
    // The owner's own agy servers survive.
    await mkdir(join(agyMcpConfig, ".."), { recursive: true });
    await writeFile(agyMcpConfig, JSON.stringify({ mcpServers: { mine: { serverUrl: "x" } } }));

    const run = add("ping");
    expect(await tick(deps)).toBe("ran");
    expect(seen!.req).toMatchObject({ model: null, effort: "low", mcpConfigPath: null });
    expect(seen!.req.prompt).toMatch(/^# Questline agent/);
    expect(seen!.req.prompt).toContain("get_profile");
    expect(seen!.mode).toBe(0o600);
    expect(seen!.config.mcpServers.mine).toEqual({ serverUrl: "x" });
    expect(seen!.config.mcpServers.questline).toEqual({
      disabled: false,
      serverUrl: "http://127.0.0.1:3801/mcp",
      headers: { Authorization: "Bearer qlt_secret", "X-Questline-Run": run.id },
    });
    expect(JSON.parse(await readFile(agyMcpConfig, "utf8"))).toEqual({
      mcpServers: { mine: { serverUrl: "x" } },
    });
    expect(run).toMatchObject({ outcome: "OK", provider: "gemini", model: "agy-default" });
  });

  it("accepts the empty MCP config agy creates on its first start", async () => {
    let servers: unknown = null;
    const { deps, add, agyMcpConfig } = geminiSetup(async () => {
      servers = JSON.parse(await readFile(agyMcpConfig, "utf8")).mcpServers;
      return okResult();
    });
    await mkdir(join(agyMcpConfig, ".."), { recursive: true });
    await writeFile(agyMcpConfig, "");
    const run = add("ping");
    await tick(deps);
    expect(Object.keys(servers as object)).toEqual(["questline"]);
    expect(run).toMatchObject({ outcome: "OK", provider: "gemini" });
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
});
