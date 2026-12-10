import {
  RECHECK_MS,
  WEEK_MS,
  decide,
  lighterRoute,
  pace,
  routeFor,
  runStatus,
  shareOf,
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
  /**
   * Runs of a lane (translate.ts, RUNNER_TRANSLATE_LANES) start in the background, one per lane, beside
   * at most one other job. Off (the `once` command, tests), every run is awaited as before.
   */
  parallel?: boolean;
  /** Kept between ticks. */
  state?: WorkerState;
}

export interface WorkerState {
  /** Until when Gemini is set aside. */
  geminiPausedUntil: Date | null;
  /** Until when Claude's lanes are set aside after a run hit a plan limit. Other jobs follow the governor. */
  claudePausedUntil?: Date | null;
  /** Lane runs going on in the background, by lane name. */
  running?: Map<string, { provider: "claude" | "gemini"; job: string; done: Promise<void> }>;
}

/** Lane runs going on at once, at most (RUNNER_TRANSLATE_LANES allows two per provider). */
export const MAX_LANE_RUNS = 4;

/** A run queued for a lane carries it in its input: `{ lane: { name, provider } }`. */
export type RunLane = { name: string; provider: "claude" | "gemini" };

export function laneOf(input: unknown): RunLane | null {
  const lane = (input as { lane?: Partial<RunLane> } | null)?.lane;
  return lane &&
    typeof lane.name === "string" &&
    (lane.provider === "claude" || lane.provider === "gemini")
    ? { name: lane.name, provider: lane.provider }
    : null;
}

const label = (run: QueuedRun, lane: RunLane | null) =>
  `${run.id} ${run.job}${lane ? ` [${lane.name}]` : ""}`;

/** Waits for the lane runs still going on (the runner is stopping). */
export async function drain(deps: WorkerDeps) {
  await Promise.allSettled([...(deps.state?.running?.values() ?? [])].map((r) => r.done));
}

/**
 * Looks at the queue once and runs at most one job in the foreground ("ran"). With `parallel`, it also
 * starts the due runs of lanes that have none going on ("started").
 */
export async function tick(deps: WorkerDeps): Promise<"ran" | "started" | "idle"> {
  const now = (deps.now ?? (() => new Date()))();
  const { store } = deps;
  deps.state ??= { geminiPausedUntil: null };
  const state = deps.state;
  const running = (state.running ??= new Map());
  const paused = state.geminiPausedUntil;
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
  // Claude runs still going on are not in the ledger yet: each counts at its job's measured cost, so
  // lanes side by side never spend more of a share than the governor allows.
  const inFlight = async (job: string) => {
    const r = routeFor(settings, job);
    if (r) spentPct[shareOf(r.class)] += (await store.estimatePct(job)) ?? 0;
  };
  for (const r of running.values()) if (r.provider === "claude") await inFlight(r.job);
  let started = false;

  for (const run of await store.candidates(now, 20)) {
    const lane = laneOf(run.input);
    // One run at a time per lane, and never more lane runs than lanes allowed.
    if (lane && (running.has(lane.name) || running.size >= MAX_LANE_RUNS)) continue;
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
    // A provider set aside pauses its own lanes only; the other provider's lanes go on.
    const aside =
      lane?.provider === "gemini"
        ? paused
        : lane?.provider === "claude"
          ? state.claudePausedUntil
          : null;
    if (aside && aside > now) {
      const note = `${lane!.provider === "gemini" ? "Gemini" : "Claude"} is set aside until ${aside.toISOString()}; this lane waits`;
      deps.log?.(`${label(run, lane)}: wait (${note})`);
      await store.update(run.id, { note, notBefore: aside });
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
      pin: lane?.provider,
      limits,
    });
    deps.log?.(`${label(run, lane)}: ${d.action} (${d.note})`);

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
      if (lane && deps.parallel) {
        const done = execute(deps, run, spec, d, lane)
          .catch((err) =>
            deps.log?.(`${label(run, lane)}: ${err instanceof Error ? err.message : String(err)}`),
          )
          .finally(() => running.delete(lane.name));
        running.set(lane.name, { provider: d.route.provider, job: run.job, done });
        if (d.route.provider === "claude") await inFlight(run.job);
        started = true;
        continue;
      }
      await execute(deps, run, spec, d, lane);
      return "ran";
    }
  }
  return started ? "started" : "idle";
}

async function execute(
  deps: WorkerDeps,
  run: QueuedRun,
  spec: JobSpec,
  d: Extract<Decision, { action: "run" }>,
  lane: RunLane | null = null,
) {
  const now = deps.now ?? (() => new Date());
  const gemini = d.route.provider === "gemini";
  const name = label(run, lane);
  const useMcp = spec.mcpTools.length > 0;
  let result: ProviderResult;
  // False when the run never reached the AI (no MCP token, the executor down): it says nothing of sign-in.
  let reached = false;
  try {
    if (useMcp && !deps.mcp) {
      throw new Error("RUNNER_MCP_TOKEN is not set: this job needs the MCP server");
    }
    // The lane is the runner's business, not the AI's.
    const input = lane ? { ...(run.input as Record<string, unknown>) } : run.input;
    if (lane) delete (input as Record<string, unknown>).lane;
    const { prompt, schema } = await loadJob(spec, input);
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

  const state = deps.state!;
  if (result.rateLimited && lane?.provider === "claude") {
    // The other Claude lane would hit the same limit: both wait for it, Gemini's lanes go on.
    const until = result.limits?.rejectedUntil ?? new Date(finishedAt.getTime() + 60 * 60_000);
    if (!state.claudePausedUntil || state.claudePausedUntil < until) {
      state.claudePausedUntil = until;
    }
  }
  if (result.rateLimited && run.attempts + 1 < MAX_ATTEMPTS) {
    const until = result.limits?.rejectedUntil ?? new Date(finishedAt.getTime() + 60 * 60_000);
    await deps.store.update(run.id, {
      ...patch,
      finishedAt: null,
      outcome: "QUEUED",
      notBefore: until,
      note: `stopped by a plan limit; tries again after ${until.toISOString()}`,
    });
    deps.log?.(`${name}: rate limited, queued again for ${until.toISOString()}`);
    return;
  }

  // A failed Gemini run sets Gemini aside for a while, and the run goes back in the queue for Claude.
  if (gemini && !result.ok) {
    const kind = result.failure ?? "other";
    const until = new Date(finishedAt.getTime() + GEMINI_PAUSE_MS[kind]);
    // Two Gemini lanes can fail together: the later end of the pause stands.
    if (!state.geminiPausedUntil || state.geminiPausedUntil < until) {
      state.geminiPausedUntil = until;
      await safeStatus(deps, { gemini: { pausedUntil: until.toISOString() } });
    }
    const why = {
      auth: "agy is not signed in",
      quota: "out of Gemini quota",
      other: "Gemini failed",
    }[kind];
    // The Claude retry overwrites the run's error, so the log keeps Gemini's.
    deps.log?.(
      `${name}: ${why}; Gemini set aside until ${until.toISOString()}. ` +
        `Error: ${(result.error ?? "none given").slice(0, 500)}`,
    );
    if (run.attempts + 1 < MAX_ATTEMPTS) {
      // A Gemini lane stays on Gemini: its run waits for the pause to end.
      await deps.store.update(run.id, {
        ...patch,
        finishedAt: null,
        outcome: "QUEUED",
        notBefore: lane ? until : null,
        note: lane
          ? `${why}; Gemini set aside until ${until.toISOString()}, so this lane waits for it`
          : `${why}; Gemini set aside until ${until.toISOString()}, so this run goes to Claude`,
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
  deps.log?.(`${name}: ${result.ok ? "ok" : `failed: ${result.error}`}`);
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
