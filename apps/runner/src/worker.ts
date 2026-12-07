import { chmod, copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RECHECK_MS, ROUTES, WEEK_MS, decide, pace, type Decision } from "@questline/ai";
import { AGENTS_DIR, JOBS, loadJob, type JobSpec } from "./jobs";
import { emptyResult, type Provider, type ProviderResult } from "./provider";
import type { QueuedRun, RunPatch, Store } from "./store";

/** A run refused by a rate limit is queued again for the reset, at most this many tries in all. */
export const MAX_ATTEMPTS = 3;

export interface WorkerDeps {
  store: Store;
  providers: { claude: Provider; gemini: Provider | null };
  /** Private folder the AI runs in. Holds the house rules and, during a run, its MCP config. */
  workdir: string;
  mcp: { url: string; token: string } | null;
  now?: () => Date;
  log?: (msg: string) => void;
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
      geminiAvailable: deps.providers.gemini !== null,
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
        model: d.route.provider === "claude" ? d.route.model : "agy-default",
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
  const provider = d.route.provider === "claude" ? deps.providers.claude : deps.providers.gemini!;
  const mcpConfigPath = join(deps.workdir, `run-${run.id}.mcp.json`);
  let result: ProviderResult;
  try {
    const { prompt, schema } = await loadJob(spec, run.input);
    const useMcp = d.route.provider === "claude" && spec.mcpTools.length > 0;
    if (useMcp) {
      if (!deps.mcp) throw new Error("RUNNER_MCP_TOKEN is not set: this job needs the MCP server");
      const config = {
        mcpServers: {
          questline: {
            type: "http",
            url: deps.mcp.url,
            headers: { Authorization: `Bearer ${deps.mcp.token}`, "X-Questline-Run": run.id },
          },
        },
      };
      await writeFile(mcpConfigPath, JSON.stringify(config), { mode: 0o600 });
    }
    result = await provider({
      runId: run.id,
      model: d.route.provider === "claude" ? d.route.model : null,
      effort: d.route.effort,
      prompt,
      schema,
      mcpConfigPath: useMcp ? mcpConfigPath : null,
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

  const output = result.structured ?? (result.text !== null ? { text: result.text } : null);
  await deps.store.update(run.id, {
    ...patch,
    outcome: result.ok ? "OK" : "FAILED",
    result: output as RunPatch["result"],
  });
  deps.log?.(`${run.id} ${run.job}: ${result.ok ? "ok" : `failed: ${result.error}`}`);
}
