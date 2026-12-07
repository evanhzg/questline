import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { RECHECK_MS, ROUTES, WEEK_MS, decide, pace, type Decision } from "@questline/ai";
import { AGENTS_DIR, JOBS, loadJob, type JobSpec } from "./jobs";
import { emptyResult, type Provider, type ProviderResult } from "./provider";
import type { QueuedRun, RunPatch, Store } from "./store";

/** A run refused by a limit, or failed on Gemini, is queued again at most this many tries in all. */
export const MAX_ATTEMPTS = 3;

/** How long Gemini is set aside after a failed run; its jobs go to Claude meanwhile. */
export const GEMINI_PAUSE_MS = { auth: 6 * 3_600_000, quota: 3_600_000, other: 15 * 60_000 };

/** Where agy reads its MCP servers. It has no per-run config, so the runner adds an entry per run. */
export const AGY_MCP_CONFIG = join(homedir(), ".gemini", "config", "mcp_config.json");

export interface WorkerDeps {
  store: Store;
  providers: { claude: Provider; gemini: Provider | null };
  /** Gemini first whenever it is set up and not paused (the default once agy is set up). */
  preferGemini?: boolean;
  /** Shown in the ledger for Gemini runs. */
  geminiModel?: string;
  agyMcpConfig?: string;
  /** Private folder the AI runs in. Holds the house rules and, during a run, its MCP config. */
  workdir: string;
  mcp: { url: string; token: string } | null;
  now?: () => Date;
  log?: (msg: string) => void;
  /** Kept between ticks: until when Gemini is set aside. */
  state?: { geminiPausedUntil: Date | null };
}

/** Adds (or, with null, removes) the Questline server in agy's MCP config, keeping any other server. */
async function setAgyMcp(path: string, entry: Record<string, unknown> | null) {
  let config: { mcpServers?: Record<string, unknown> } = {};
  try {
    // agy creates this file empty on its first start.
    const text = await readFile(path, "utf8");
    if (text.trim()) config = JSON.parse(text);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      if (!entry) return; // removing: leave a file we cannot read alone
      throw new Error(
        `cannot read ${path} (${(err as Error).message}); remove comments from it or delete it`,
      );
    }
  }
  config.mcpServers ??= {};
  if (entry) config.mcpServers.questline = entry;
  else delete config.mcpServers.questline;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(config, null, 2), { mode: 0o600 });
  await chmod(path, 0o600);
}

/** Copies the house rules into the workdir. It sits outside the repo, so the repo's CLAUDE.md is not loaded. */
export async function prepareWorkdir(workdir: string) {
  await mkdir(workdir, { recursive: true, mode: 0o700 });
  await chmod(workdir, 0o700);
  await copyFile(join(AGENTS_DIR, "CLAUDE.md"), join(workdir, "CLAUDE.md"));
}

/** Looks at the queue once and runs at most one job. */
export async function tick(deps: WorkerDeps): Promise<"ran" | "idle"> {
  const now = (deps.now ?? (() => new Date()))();
  const { store } = deps;
  deps.state ??= { geminiPausedUntil: null };
  const paused = deps.state.geminiPausedUntil;
  const geminiAvailable = deps.providers.gemini !== null && !(paused && paused > now);
  const p = pace(await store.latestUsage(), now);
  const spentPct = p.weekResetsAt
    ? await store.spentPct(new Date(p.weekResetsAt.getTime() - WEEK_MS))
    : { interactive: 0, scheduled: 0 };

  for (const run of await store.candidates(now, 20)) {
    const spec = JOBS[run.job];
    const route = ROUTES[run.job];
    if (!spec || !route) {
      await store.update(run.id, {
        outcome: "FAILED",
        error: `the runner has no job "${run.job}"`,
        finishedAt: now,
      });
      continue;
    }
    const d = decide({
      route,
      pace: p,
      now,
      approved: run.approvedAt !== null,
      spentPct,
      estimatePct: await store.estimatePct(run.job),
      geminiAvailable,
      preferGemini: deps.preferGemini ?? false,
    });
    deps.log?.(`${run.id} ${run.job}: ${d.action} (${d.note})`);

    if (d.action === "wait") {
      await store.update(run.id, {
        mode: d.mode,
        note: d.note,
        notBefore: d.until ?? new Date(now.getTime() + RECHECK_MS),
      });
    } else if (d.action === "ask") {
      await store.update(run.id, { outcome: "AWAITING_APPROVAL", mode: d.mode, note: d.note });
    } else if (d.action === "rules") {
      // The rules-only fallbacks arrive with the jobs that have them; until then the run is skipped.
      await store.update(run.id, {
        outcome: "SKIPPED_BY_GOVERNOR",
        provider: "none",
        model: "none",
        effort: "none",
        mode: d.mode,
        note: d.note,
        finishedAt: now,
      });
    } else {
      const claimed = await store.claim(run.id, {
        provider: d.route.provider,
        model: d.route.provider === "claude" ? d.route.model : (deps.geminiModel ?? "agy-default"),
        effort: d.route.effort,
        mode: d.mode,
        note: d.note,
        startedAt: now,
        finishedAt: null,
        notBefore: null,
        attempts: run.attempts + 1,
        weekPctBefore: p.weekPct,
        fiveHourPctBefore: p.fiveHourPct,
      });
      if (!claimed) continue;
      await execute(deps, run, spec, d);
      return "ran";
    }
  }
  return "idle";
}

async function execute(
  deps: WorkerDeps,
  run: QueuedRun,
  spec: JobSpec,
  d: Extract<Decision, { action: "run" }>,
) {
  const now = deps.now ?? (() => new Date());
  const gemini = d.route.provider === "gemini";
  const provider = gemini ? deps.providers.gemini! : deps.providers.claude;
  const mcpConfigPath = join(deps.workdir, `run-${run.id}.mcp.json`);
  const agyMcpConfig = deps.agyMcpConfig ?? AGY_MCP_CONFIG;
  const useMcp = spec.mcpTools.length > 0;
  let result: ProviderResult;
  try {
    let { prompt, schema } = await loadJob(spec, run.input);
    if (useMcp) {
      if (!deps.mcp) throw new Error("RUNNER_MCP_TOKEN is not set: this job needs the MCP server");
      const headers = { Authorization: `Bearer ${deps.mcp.token}`, "X-Questline-Run": run.id };
      if (gemini) {
        await setAgyMcp(agyMcpConfig, { disabled: false, serverUrl: deps.mcp.url, headers });
      } else {
        const config = { mcpServers: { questline: { type: "http", url: deps.mcp.url, headers } } };
        await writeFile(mcpConfigPath, JSON.stringify(config), { mode: 0o600 });
      }
    }
    // Claude reads the house rules from CLAUDE.md in its folder; agy gets them in the prompt.
    if (gemini)
      prompt = `${await readFile(join(AGENTS_DIR, "CLAUDE.md"), "utf8")}\n---\n\n${prompt}`;
    result = await provider({
      runId: run.id,
      model: d.route.provider === "claude" ? d.route.model : null,
      effort: d.route.effort,
      prompt,
      schema,
      mcpConfigPath: useMcp && !gemini ? mcpConfigPath : null,
      mcpTools: spec.mcpTools,
      builtinTools: spec.builtinTools,
      maxTurns: spec.maxTurns,
      maxBudgetUsd: spec.maxBudgetUsd,
      timeoutMs: spec.timeoutMs,
      cwd: deps.workdir,
    });
  } catch (err) {
    result = emptyResult(err instanceof Error ? err.message : String(err));
  } finally {
    await rm(mcpConfigPath, { force: true });
    if (gemini && useMcp) await setAgyMcp(agyMcpConfig, null).catch(() => {});
  }

  const finishedAt = now();
  if (result.limits) await deps.store.recordUsage(result.limits, finishedAt);

  const patch: RunPatch = {
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cacheReadTokens: result.cacheReadTokens,
    cacheWriteTokens: result.cacheWriteTokens,
    numTurns: result.numTurns,
    toolCalls: result.toolCalls,
    costUsdEstimate: result.costUsd,
    durationMs: result.durationMs,
    sessionRef: result.sessionId,
    fiveHourPctAfter: result.limits?.fiveHourPct ?? null,
    weekPctAfter: result.limits?.weekPct ?? null,
    error: result.error,
    finishedAt,
  };

  if (result.rateLimited && run.attempts + 1 < MAX_ATTEMPTS) {
    const until = result.limits?.rejectedUntil ?? new Date(finishedAt.getTime() + 60 * 60_000);
    await deps.store.update(run.id, {
      ...patch,
      finishedAt: null,
      outcome: "QUEUED",
      notBefore: until,
      note: `stopped by a plan limit; tries again after ${until.toISOString()}`,
    });
    deps.log?.(`${run.id} ${run.job}: rate limited, queued again for ${until.toISOString()}`);
    return;
  }

  // A failed Gemini run sets Gemini aside for a while, and the run goes back in the queue for Claude.
  if (gemini && !result.ok) {
    const kind = result.failure ?? "other";
    const until = new Date(finishedAt.getTime() + GEMINI_PAUSE_MS[kind]);
    deps.state!.geminiPausedUntil = until;
    const why = {
      auth: "agy is not signed in",
      quota: "out of Gemini quota",
      other: "Gemini failed",
    }[kind];
    // The Claude retry overwrites the run's error, so the log keeps Gemini's.
    deps.log?.(
      `${run.id} ${run.job}: ${why}; Gemini set aside until ${until.toISOString()}. ` +
        `Error: ${(result.error ?? "none given").slice(0, 500)}`,
    );
    if (run.attempts + 1 < MAX_ATTEMPTS) {
      await deps.store.update(run.id, {
        ...patch,
        finishedAt: null,
        outcome: "QUEUED",
        notBefore: null,
        note: `${why}; Gemini set aside until ${until.toISOString()}, so this run goes to Claude`,
      });
      return;
    }
  }

  const output = result.structured ?? (result.text !== null ? { text: result.text } : null);
  await deps.store.update(run.id, {
    ...patch,
    outcome: result.ok ? "OK" : "FAILED",
    result: output as RunPatch["result"],
  });
  deps.log?.(`${run.id} ${run.job}: ${result.ok ? "ok" : `failed: ${result.error}`}`);
}
