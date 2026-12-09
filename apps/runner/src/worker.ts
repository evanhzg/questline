import {
  RECHECK_MS,
  WEEK_MS,
  decide,
  lighterRoute,
  pace,
  routeFor,
  runStatus,
  type Decision,
} from "@questline/ai";
import type { ExecRequest, Executor } from "./exec";
import { JOBS, loadJob, type JobSpec } from "./jobs";
import { emptyResult, type ProviderResult } from "./provider";
import type { QueuedRun, RunPatch, Store } from "./store";

/** A run refused by a limit, or failed on Gemini, is queued again at most this many tries in all. */
export const MAX_ATTEMPTS = 3;

/** How long Gemini is set aside after a failed run; its jobs go to Claude meanwhile. */
export const GEMINI_PAUSE_MS = { auth: 6 * 3_600_000, quota: 3_600_000, other: 15 * 60_000 };

export interface WorkerDeps {
  store: Store;
  /** Runs the AI: in this process, or through the AI executor (exec.ts, executor.ts). */
  executor: Executor;
  /** agy is set up where the executor runs. */
  geminiAvailable: boolean;
  /** Gemini first whenever it is set up and not paused (the default once agy is set up). */
  preferGemini?: boolean;
  /** Gemini model to ask for, and to show in the ledger; unset uses agy's default. */
  geminiModel?: string;
  mcp: { url: string; token: string } | null;
  now?: () => Date;
  log?: (msg: string) => void;
  /** Kept between ticks: until when Gemini is set aside. */
  state?: { geminiPausedUntil: Date | null };
}

/** Looks at the queue once and runs at most one job. */
export async function tick(deps: WorkerDeps): Promise<"ran" | "idle"> {
  const now = (deps.now ?? (() => new Date()))();
  const { store } = deps;
  deps.state ??= { geminiPausedUntil: null };
  const paused = deps.state.geminiPausedUntil;
  // The owner's switches on /settings (4.2): a provider off is never used, a job off is skipped.
  const settings = await store.aiSettings();
  const geminiAvailable =
    deps.geminiAvailable && settings.providers.gemini && !(paused && paused > now);
  // The owner's budget shares and limits (4.3): the plan's, or stricter.
  const limits = settings.usage;
  const p = pace(await store.latestUsage(), now, limits);
  const spentPct = p.weekResetsAt
    ? await store.spentPct(new Date(p.weekResetsAt.getTime() - WEEK_MS))
    : { interactive: 0, scheduled: 0 };

  for (const run of await store.candidates(now, 20)) {
    const spec = JOBS[run.job];
    const route = routeFor(settings, run.job);
    if (!spec || !route) {
      await store.update(run.id, {
        outcome: "FAILED",
        error: `the runner has no job "${run.job}"`,
        finishedAt: now,
      });
      continue;
    }
    const setting = settings.jobs[run.job];
    const d = decide({
      // Approved with the cheaper option (4.3): the job's lean route in place of its normal one.
      route: run.lighter ? (lighterRoute(route) ?? route) : route,
      pace: p,
      now,
      approved: run.approvedAt !== null,
      spentPct,
      estimatePct: await store.estimatePct(run.job),
      geminiAvailable,
      preferGemini: deps.preferGemini ?? false,
      jobOff: setting?.off ?? false,
      claudeOff: !settings.providers.claude,
      limits,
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
  const useMcp = spec.mcpTools.length > 0;
  let result: ProviderResult;
  // False when the run never reached the AI (no MCP token, the executor down): it says nothing of sign-in.
  let reached = false;
  try {
    if (useMcp && !deps.mcp) {
      throw new Error("RUNNER_MCP_TOKEN is not set: this job needs the MCP server");
    }
    const { prompt, schema } = await loadJob(spec, run.input);
    const req: ExecRequest = {
      runId: run.id,
      provider: d.route.provider,
      model: d.route.provider === "claude" ? d.route.model : (deps.geminiModel ?? null),
      effort: d.route.effort,
      prompt,
      schema,
      mcpTools: spec.mcpTools,
      builtinTools: spec.builtinTools,
      maxTurns: spec.maxTurns,
      maxBudgetUsd: spec.maxBudgetUsd,
      timeoutMs: spec.timeoutMs,
      mcp: useMcp ? deps.mcp : null,
    };
    result = await deps.executor(req);
    reached = true;
  } catch (err) {
    result = emptyResult(err instanceof Error ? err.message : String(err));
  }

  const finishedAt = now();
  if (result.limits) await deps.store.recordUsage(result.limits, finishedAt);
  if (reached) await recordProvider(deps, d.route.provider, result, finishedAt);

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
    await safeStatus(deps, { gemini: { pausedUntil: until.toISOString() } });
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

/** The status is for the settings page: a failure to write it never stops a run. */
async function safeStatus(
  deps: WorkerDeps,
  patch: Parameters<WorkerDeps["store"]["recordStatus"]>[0],
) {
  try {
    await deps.store.recordStatus(patch);
  } catch (err) {
    deps.log?.(`could not save the AI status: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** What a run tells about its provider's sign-in (4.2). A rate limit says nothing about it. */
function recordProvider(
  deps: WorkerDeps,
  provider: "claude" | "gemini",
  result: ProviderResult,
  at: Date,
) {
  if (!result.ok && result.rateLimited) return;
  const failure = result.ok ? null : (result.failure ?? "other");
  return safeStatus(deps, {
    seenAt: at.toISOString(),
    [provider]: runStatus(result.ok, failure, result.error, at),
  });
}
