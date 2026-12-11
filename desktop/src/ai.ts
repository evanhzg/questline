// Questline desktop agent, AI part (task 7.5): a friend's AI jobs on their own plan, on their PC.
// The agent asks Questline for the friend's queued jobs with its desktop-agent token, runs each one with
// the Claude Code signed in on this PC (their plan; it refuses to run on an API key), and posts the
// result. The AI reaches Questline over MCP with a token made for that run, on the friend's account only.
// Their own use comes first: no job starts while their plan is above 80% of the 5-hour window or 70% of
// the week, as last seen from Claude Code.
import { join } from "node:path";
import { claudeProvider } from "@questline/runner/claude";
import { localExecutor, type ExecRequest } from "@questline/runner/exec";
import { JOBS, loadJob } from "@questline/runner/jobs";
import { emptyResult, type ProviderResult, type RateLimits } from "@questline/runner/provider";

export const FIVE_HOUR_MAX = 80;
export const WEEK_MAX = 70;
export const POLL_MS = 15_000;
/** After a refusal (wrong mode on /settings, bad token), ask again less often. */
export const REFUSED_POLL_MS = 120_000;

export interface PcRun {
  id: string;
  job: string;
  input: unknown;
  model: string;
  effort: string;
  mcp: { url: string; token: string };
}

/** Why the agent waits, or null to go on. Limits past their reset no longer count. */
export function waitReason(limits: RateLimits | null, now: Date): string | null {
  if (!limits) return null;
  if (limits.rejectedUntil && limits.rejectedUntil > now)
    return `your plan is at its limit until ${limits.rejectedUntil.toLocaleTimeString()}`;
  if (limits.fiveHourPct >= FIVE_HOUR_MAX && limits.fiveHourResetsAt > now)
    return `your plan is at ${limits.fiveHourPct}% of its 5-hour window`;
  if (limits.weekPct >= WEEK_MAX && limits.weekResetsAt > now)
    return `your plan is at ${limits.weekPct}% of its week`;
  return null;
}

export interface AiDeps {
  claim(): Promise<{ run: PcRun | null } | { error: string }>;
  finish(runId: string, body: object): Promise<void>;
  execute(req: ExecRequest): Promise<ProviderResult>;
  say(msg: string): void;
  now?: () => Date;
}

/** What the agent last saw of its plan, kept between jobs. */
export interface AiState {
  limits: RateLimits | null;
  refused: string | null;
}

/**
 * One look: waits if the plan is busy, else takes one job, runs it and reports it. Returns how long to
 * wait before the next look.
 */
export async function aiTick(deps: AiDeps, state: AiState): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const busy = waitReason(state.limits, now);
  if (busy) {
    deps.say(`waiting: ${busy}`);
    return POLL_MS * 4;
  }
  const got = await deps.claim();
  if ("error" in got) {
    if (got.error !== state.refused) deps.say(`Questline says: ${got.error}`);
    state.refused = got.error;
    return REFUSED_POLL_MS;
  }
  state.refused = null;
  const run = got.run;
  if (!run) return POLL_MS;
  const spec = JOBS[run.job];
  let result: ProviderResult;
  if (!spec) {
    result = emptyResult(`This agent does not know the job "${run.job}": update it (git pull).`);
  } else {
    deps.say(`running ${run.job}`);
    try {
      const { prompt, schema } = await loadJob(spec, run.input);
      result = await deps.execute({
        runId: run.id,
        provider: "claude",
        model: run.model,
        effort: run.effort as ExecRequest["effort"],
        prompt,
        schema,
        mcpTools: spec.mcpTools,
        builtinTools: spec.builtinTools,
        maxTurns: spec.maxTurns,
        maxBudgetUsd: spec.maxBudgetUsd,
        timeoutMs: spec.timeoutMs,
        mcp: spec.mcpTools.length ? run.mcp : null,
      });
    } catch (e) {
      result = emptyResult(e instanceof Error ? e.message : String(e));
    }
  }
  if (result.limits) state.limits = result.limits;
  await deps.finish(run.id, {
    ok: result.ok,
    result: result.structured ?? (result.text !== null ? { text: result.text } : undefined),
    error: result.ok
      ? null
      : result.failure === "auth"
        ? "Claude Code is not signed in to your plan on your PC (claude auth login)."
        : (result.error ?? "failed").slice(0, 2000),
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cacheReadTokens: result.cacheReadTokens,
    cacheWriteTokens: result.cacheWriteTokens,
    numTurns: result.numTurns,
    toolCalls: result.toolCalls,
    costUsd: result.costUsd,
    durationMs: result.durationMs,
    fiveHourPct: result.limits?.fiveHourPct ?? null,
    weekPct: result.limits?.weekPct ?? null,
  });
  deps.say(`${run.job}: ${result.ok ? "done" : `failed (${result.error ?? "no reason"})`}`);
  return 0;
}

/** The agent's links to Questline and to Claude Code on this PC. */
export function httpAiDeps(url: string, token: string, home: string, bin = "claude"): AiDeps {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  return {
    claim: async () => {
      const res = await fetch(`${url}/api/agent/ai/claim`, { method: "POST", headers });
      const body = (await res.json().catch(() => ({}))) as { run?: PcRun | null; error?: string };
      if (res.status === 401) return { error: "the device token is not valid (QUESTLINE_TOKEN)" };
      if (!res.ok) return { error: body.error ?? `HTTP ${res.status}` };
      return { run: body.run ?? null };
    },
    finish: async (runId, body) => {
      const res = await fetch(`${url}/api/agent/ai/${encodeURIComponent(runId)}/finish`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`could not report the run: HTTP ${res.status}`);
    },
    // Their plan: the stream guard stops any run that would use an API key instead.
    execute: localExecutor({
      providers: { claude: claudeProvider(bin, { auth: "plan" }), gemini: null },
      workdir: join(home, "ai"),
    }),
    say: (msg) => console.log(`${new Date().toLocaleTimeString()}  ${msg}`),
  };
}

/** Runs until stopped. */
export async function aiLoop(deps: AiDeps) {
  const state: AiState = { limits: null, refused: null };
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => (stopping = true));
  deps.say("AI runner started: your jobs, on your plan");
  while (!stopping) {
    let wait = POLL_MS;
    try {
      wait = await aiTick(deps, state);
    } catch (e) {
      deps.say(`error: ${e instanceof Error ? e.message : e}`);
    }
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}
