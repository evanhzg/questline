/**
 * Google AI Pro through the Antigravity CLI (`agy -p`). It runs under a pseudo-terminal (`script`),
 * since a reported bug can hang headless runs without one.
 *
 * Output, as `agy` 1.5 prints it with `--output-format json`: one line
 * {"conversation_id","status":"SUCCESS"|"ERROR","response","error","num_turns","usage":{...},"finished_reason"}.
 * A failed turn also prints `AGY_ERROR: {...}` with a canonical status. Without a sign-in, agy prints a
 * Google link, waits 60 s for a pasted code, and ends with "authentication failed or timed out".
 *
 * MCP: agy reads servers only from ~/.gemini/config/mcp_config.json, so the worker writes the
 * Questline entry there for the run (see worker.ts).
 */
import { childEnv, emptyResult, runProcess, type Provider, type ProviderRequest } from "./provider";

/** The prompt and options travel as environment variables, so nothing needs shell quoting. */
const SCRIPT =
  'exec "$QL_AGY" -p "$QL_PROMPT" --output-format json --effort "$QL_EFFORT" ' +
  '--print-timeout "$QL_TIMEOUT" --disable-slash-commands --sandbox ' +
  '${QL_MODEL:+--model "$QL_MODEL"} ${QL_SCHEMA:+--json-schema "$QL_SCHEMA"}';

export function agyEnv(bin: string, req: ProviderRequest, model?: string): NodeJS.ProcessEnv {
  return {
    ...childEnv(),
    QL_AGY: bin,
    QL_PROMPT: req.prompt,
    QL_EFFORT: req.effort,
    QL_TIMEOUT: `${Math.ceil(req.timeoutMs / 1000)}s`,
    ...(model && { QL_MODEL: model }),
    ...(req.schema && { QL_SCHEMA: req.schema }),
  };
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

const tryJson = (s: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The result object agy printed (the last JSON line that is not an AGY_ERROR), and its error line. */
export function parseAgyOutput(raw: string): {
  result: Record<string, unknown> | null;
  agyError: Record<string, unknown> | null;
} {
  const lines = raw
    .replace(ANSI, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim());
  let result: Record<string, unknown> | null = null;
  let agyError: Record<string, unknown> | null = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!agyError && line.startsWith("AGY_ERROR:")) agyError = tryJson(line.slice(10).trim());
    else if (!result && line.startsWith("{")) result = tryJson(line);
  }
  return { result, agyError };
}

const QUOTA = /quota|resource.?exhausted|rate.?limit|\b429\b|prepaid balance|spend.?cap/i;
const AUTH = /authenticat|sign.?in|log.?in|unauthenticated|credential/i;

/** agy's arguments, for Windows, where it starts directly: `script` (a pseudo-terminal) is Linux's. */
export function agyArgs(req: ProviderRequest, model?: string): string[] {
  return [
    "-p",
    req.prompt,
    "--output-format",
    "json",
    "--effort",
    req.effort,
    "--print-timeout",
    `${Math.ceil(req.timeoutMs / 1000)}s`,
    "--disable-slash-commands",
    "--sandbox",
    ...(model ? ["--model", model] : []),
    ...(req.schema ? ["--json-schema", req.schema] : []),
  ];
}

export function agyProvider(bin: string, model?: string): Provider {
  return async (req) => {
    let out = "";
    const windows = process.platform === "win32";
    const run = await runProcess(
      windows ? bin : "script",
      windows ? agyArgs(req, req.model ?? model) : ["-q", "-e", "-c", SCRIPT, "/dev/null"],
      {
        cwd: req.cwd,
        env: windows ? childEnv() : agyEnv(bin, req, req.model ?? model),
        timeoutMs: req.timeoutMs + 90_000,
        signal: req.signal,
      },
      (line) => {
        if (out.length < 1_000_000) out += line + "\n";
      },
    );
    const r = emptyResult();
    r.durationMs = run.durationMs;
    const { result: json, agyError } = parseAgyOutput(out);
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);

    if (json) {
      r.ok = json.status === "SUCCESS" && run.code === 0 && !run.stopped;
      r.sessionId = str(json.conversation_id);
      r.text = str(json.response);
      r.numTurns = typeof json.num_turns === "number" ? json.num_turns : null;
      const u = (json.usage ?? {}) as Record<string, unknown>;
      const n = (v: unknown) => (typeof v === "number" ? v : null);
      r.inputTokens = n(u.input_tokens);
      r.outputTokens = n(u.output_tokens);
      r.cacheReadTokens = n(u.cache_read_tokens);
      r.structured =
        json.structured_output ??
        json.structuredOutput ??
        (req.schema && r.text ? tryJson(r.text) : null);
      // agy reports SUCCESS even when it stopped because a tool was refused. With a schema, the
      // answer must be that one JSON object; anything else is a failure, and Claude takes the job.
      if (r.ok && req.schema && !r.structured) {
        r.ok = false;
        json.error ||= "agy returned no structured result (a tool may have been refused)";
      }
    }
    if (!r.ok) {
      const reason = [
        run.stopped,
        str(json?.error),
        agyError ? JSON.stringify(agyError) : null,
        json
          ? null
          : out.replace(ANSI, "").trim().slice(-1000) || `agy exited with code ${run.code}`,
      ]
        .filter(Boolean)
        .join("; ");
      r.error = (reason || "agy reported an error").slice(0, 2000);
      r.failure = AUTH.test(r.error) ? "auth" : QUOTA.test(r.error) ? "quota" : "other";
    }
    return r;
  };
}
