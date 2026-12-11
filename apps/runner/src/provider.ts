import { spawn } from "node:child_process";
import type { Effort } from "@questline/ai";

export interface ProviderRequest {
  runId: string;
  model: string | null;
  effort: Effort;
  prompt: string;
  /** JSON schema text for a structured result, or null. */
  schema: string | null;
  /** Path to a private MCP config file for this run, or null for no MCP. */
  mcpConfigPath: string | null;
  mcpTools: string[];
  builtinTools: string[];
  maxTurns: number;
  maxBudgetUsd: number;
  timeoutMs: number;
  cwd: string;
  signal?: AbortSignal;
}

/** Both Pro windows as a run reports them, in percent. */
export interface RateLimits {
  fiveHourPct: number;
  fiveHourResetsAt: Date;
  weekPct: number;
  weekResetsAt: Date;
  /** Set when a window refused the run: when that window resets. */
  rejectedUntil: Date | null;
}

export interface ProviderResult {
  ok: boolean;
  sessionId: string | null;
  text: string | null;
  structured: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costUsd: number | null;
  numTurns: number | null;
  toolCalls: number;
  durationMs: number;
  limits: RateLimits | null;
  rateLimited: boolean;
  error: string | null;
  /**
   * Why a run failed: not signed in, out of quota, or anything else. Null when it did not fail, or was
   * stopped. The worker sets Gemini aside on any; for Claude it only feeds the sign-in status (4.2).
   */
  failure: "auth" | "quota" | "other" | null;
}

export type Provider = (req: ProviderRequest) => Promise<ProviderResult>;

export const emptyResult = (error: string | null = null): ProviderResult => ({
  ok: false,
  sessionId: null,
  text: null,
  structured: null,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  costUsd: null,
  numTurns: null,
  toolCalls: 0,
  durationMs: 0,
  limits: null,
  rateLimited: false,
  error,
  failure: null,
});

/**
 * The AI process sees only what it needs to run: no database URLs, session secret or MCP token (the
 * token reaches it through a private config file), and no API key, so Claude can only use the plan's sign-in.
 */
const PASS_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "LC_ALL",
  "TZ",
  "TMPDIR",
  "TERM",
  "CLAUDE_CONFIG_DIR",
  "DISABLE_AUTOUPDATER",
  // Windows (the friend's PC agent, 7.5): where programs keep their sign-ins and how they start.
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "USERPROFILE",
  "USERNAME",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "TEMP",
  "TMP",
];
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of PASS_ENV) if (env[k] !== undefined) out[k] = env[k];
  for (const k of Object.keys(env)) if (k.startsWith("XDG_")) out[k] = env[k];
  return out;
}

/** Runs a command, feeds it stdin, hands each stdout line to `onLine`, and stops it at the timeout. */
export function runProcess(
  bin: string,
  args: string[],
  opts: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdin?: string;
    timeoutMs: number;
    /** Stops the process early, for example when the runner that asked for it goes away. */
    signal?: AbortSignal;
  },
  onLine: (line: string, stop: (reason: string) => void) => void,
): Promise<{ code: number | null; stderr: string; stopped: string | null; durationMs: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stopped: string | null = null;
    let stderr = "";
    let buf = "";
    const stop = (reason: string) => {
      if (stopped) return;
      stopped = reason;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
    };
    const timer = setTimeout(
      () => stop(`timed out after ${opts.timeoutMs / 1000} s`),
      opts.timeoutMs,
    );
    if (opts.signal?.aborted) stop("cancelled");
    opts.signal?.addEventListener("abort", () => stop("cancelled"), { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line, stop);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c: string) => {
      if (stderr.length < 8000) stderr += c;
    });
    child.on("error", (err) => {
      stopped ??= `could not start ${bin}: ${err.message}`;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (buf.trim()) onLine(buf.trim(), stop);
      resolve({ code, stderr: stderr.trim(), stopped, durationMs: Date.now() - started });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(opts.stdin ?? "");
  });
}
