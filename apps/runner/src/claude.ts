/**
 * Claude Pro through `claude -p` (Claude Code, headless), signed in once on the runner's machine.
 * Never `--bare` for the owner: bare mode skips the plan sign-in. The key runner (7.5) passes `--bare`
 * on purpose, with a friend's API key, so it can never fall back on a plan.
 */
import { MODELS } from "@questline/ai";
import {
  childEnv,
  emptyResult,
  runProcess,
  type Provider,
  type ProviderRequest,
  type ProviderResult,
  type RateLimits,
} from "./provider";

const PINNED = new Set<string>(Object.values(MODELS));

/**
 * Claude Code's words when the plan's sign-in is missing or expired ("Not logged in · Please run
 * /login", "Invalid API key", "OAuth token has expired", an authentication_error). The settings page
 * shows Claude as signed out after one (4.2).
 */
export const CLAUDE_AUTH =
  /not logged in|run \/login|invalid api key|oauth token|authentication_error|unauthori[sz]ed/i;

export function claudeArgs(req: ProviderRequest): string[] {
  if (!req.model || !PINNED.has(req.model)) throw new Error(`model ${req.model} is not pinned`);
  const args = [
    "-p",
    "--model",
    req.model,
    "--effort",
    req.effort,
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    req.builtinTools.join(","),
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--max-turns",
    String(req.maxTurns),
    "--max-budget-usd",
    String(req.maxBudgetUsd),
  ];
  const allowed = [...req.mcpTools.map((t) => `mcp__questline__${t}`), ...req.builtinTools];
  if (allowed.length) args.push("--allowedTools", allowed.join(","));
  args.push("--strict-mcp-config");
  if (req.mcpConfigPath) args.push("--mcp-config", req.mcpConfigPath);
  if (req.schema) args.push("--json-schema", req.schema);
  return args;
}

interface Window {
  utilization?: number;
  resetsAt?: number;
  status?: string;
}

const pct = (u: number) => Math.round(u * 1000) / 10;
const epoch = (s: number) => new Date(s * 1000);

/** Folds `claude -p --output-format stream-json` lines into one result. */
export class ClaudeStream {
  result: ProviderResult = emptyResult("no result from claude");
  /** Set when the run must stop: it would not run on what this runner pays with. */
  abort: string | null = null;
  private sawResult = false;

  constructor(private readonly auth: "plan" | "key" = "plan") {}

  line(raw: string) {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const r = this.result;
    switch (msg.type) {
      case "system":
        if (msg.subtype === "init") {
          r.sessionId = msg.session_id ?? r.sessionId;
          const source = msg.apiKeySource ?? "none";
          if (this.auth === "plan" && source !== "none") {
            this.abort = `claude would use an API key (${source}), not the plan sign-in`;
          } else if (this.auth === "key" && source !== "ANTHROPIC_API_KEY") {
            // A friend's run (7.5) must be on their key, never on a sign-in this machine may hold.
            this.abort = `claude would not use the friend's API key (it reports ${source})`;
          }
        }
        break;
      case "assistant":
        for (const block of msg.message?.content ?? [])
          if (block?.type === "tool_use") r.toolCalls++;
        break;
      case "rate_limit_event": {
        const info = msg.rate_limit_info ?? {};
        const w = info.unifiedWindows ?? {};
        const five: Window = w.five_hour ?? {};
        const week: Window = w.seven_day ?? {};
        const prev = r.limits;
        if (
          five.utilization !== undefined &&
          week.utilization !== undefined &&
          five.resetsAt &&
          week.resetsAt
        ) {
          r.limits = {
            fiveHourPct: pct(five.utilization),
            fiveHourResetsAt: epoch(five.resetsAt),
            weekPct: pct(week.utilization),
            weekResetsAt: epoch(week.resetsAt),
            rejectedUntil: prev?.rejectedUntil ?? null,
          };
        }
        if (info.status === "rejected" && r.limits) {
          r.rateLimited = true;
          const which: Window = info.rateLimitType === "seven_day" ? week : five;
          r.limits.rejectedUntil = which.resetsAt
            ? epoch(which.resetsAt)
            : info.resetsAt
              ? epoch(info.resetsAt)
              : null;
        } else if (info.status === "rejected") {
          r.rateLimited = true;
        }
        break;
      }
      case "result": {
        this.sawResult = true;
        const u = msg.usage ?? {};
        Object.assign(r, {
          ok: msg.is_error === false && msg.subtype === "success",
          sessionId: msg.session_id ?? r.sessionId,
          text: typeof msg.result === "string" ? msg.result : null,
          structured: msg.structured_output ?? null,
          inputTokens: u.input_tokens ?? null,
          outputTokens: u.output_tokens ?? null,
          cacheReadTokens: u.cache_read_input_tokens ?? null,
          cacheWriteTokens: u.cache_creation_input_tokens ?? null,
          costUsd: msg.total_cost_usd ?? null,
          numTurns: msg.num_turns ?? null,
          error: null,
        });
        if (msg.api_error_status === 429) r.rateLimited = true;
        if (!r.ok) {
          r.error = [msg.subtype, typeof msg.result === "string" ? msg.result : null]
            .filter(Boolean)
            .join(": ")
            .slice(0, 2000);
        }
        break;
      }
    }
  }

  finish(run: { code: number | null; stderr: string; stopped: string | null; durationMs: number }) {
    const r = this.result;
    r.durationMs = run.durationMs;
    if (run.stopped) {
      r.ok = false;
      r.error = run.stopped;
    } else if (!this.sawResult) {
      r.ok = false;
      r.error = `claude exited with code ${run.code}${run.stderr ? `: ${run.stderr.slice(0, 1000)}` : ""}`;
    }
    if (!r.ok && !run.stopped) {
      r.failure = r.error && CLAUDE_AUTH.test(r.error) ? "auth" : r.rateLimited ? "quota" : "other";
    }
    return r;
  }
}

export interface ClaudeOptions {
  /** "plan" (the owner's runner): refuse an API key. "key" (the key runner): refuse anything else. */
  auth?: "plan" | "key";
  /** The child's whole environment, instead of the runner's filtered one. */
  env?: NodeJS.ProcessEnv;
  /** Flags added after the usual ones. */
  extraArgs?: string[];
}

export function claudeProvider(bin = "claude", o: ClaudeOptions = {}): Provider {
  return async (req) => {
    const stream = new ClaudeStream(o.auth ?? "plan");
    const run = await runProcess(
      bin,
      [...claudeArgs(req), ...(o.extraArgs ?? [])],
      {
        cwd: req.cwd,
        env: o.env ?? childEnv(),
        stdin: req.prompt,
        timeoutMs: req.timeoutMs,
        signal: req.signal,
      },
      (line, stop) => {
        stream.line(line);
        if (stream.abort) stop(stream.abort);
      },
    );
    return stream.finish(run);
  };
}
