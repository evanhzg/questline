/**
 * Google AI Pro through the Antigravity CLI (`agy -p`). It runs under a pseudo-terminal (`script`),
 * since a reported bug can hang headless runs without one. Its JSON output has not been checked on
 * the VPS yet, so the parser accepts the likely field names and falls back to plain text.
 * No current job routes to Gemini; research jobs will.
 */
import { childEnv, emptyResult, runProcess, type Provider, type ProviderRequest } from "./provider";

/** The prompt and options travel as environment variables, so nothing needs shell quoting. */
const SCRIPT =
  'exec "$QL_AGY" -p "$QL_PROMPT" --output-format json --effort "$QL_EFFORT" ' +
  '--print-timeout "$QL_TIMEOUT" ${QL_MODEL:+--model "$QL_MODEL"} ${QL_SCHEMA:+--json-schema "$QL_SCHEMA"}';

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

/** The last JSON object in what the terminal printed, or null. */
export function parseAgyOutput(raw: string): Record<string, unknown> | null {
  const text = raw.replace(ANSI, "").replace(/\r/g, "");
  const end = text.lastIndexOf("}");
  for (
    let start = text.indexOf("{");
    start >= 0 && start < end;
    start = text.indexOf("{", start + 1)
  ) {
    try {
      const v = JSON.parse(text.slice(start, end + 1));
      if (v && typeof v === "object") return v as Record<string, unknown>;
    } catch {
      // keep looking
    }
  }
  return null;
}

export function agyProvider(bin: string, model?: string): Provider {
  return async (req) => {
    let out = "";
    const run = await runProcess(
      "script",
      ["-q", "-e", "-c", SCRIPT, "/dev/null"],
      { cwd: req.cwd, env: agyEnv(bin, req, model), timeoutMs: req.timeoutMs + 30_000 },
      (line) => {
        if (out.length < 1_000_000) out += line + "\n";
      },
    );
    const r = emptyResult();
    r.durationMs = run.durationMs;
    if (run.stopped || run.code !== 0) {
      r.error = run.stopped ?? `agy exited with code ${run.code}: ${out.slice(-1000)}`;
      return r;
    }
    const json = parseAgyOutput(out);
    const pick = (...keys: string[]) => keys.map((k) => json?.[k]).find((v) => v !== undefined);
    const text = pick("result", "response", "text");
    r.ok = json?.is_error !== true;
    r.text = typeof text === "string" ? text : json ? null : out.replace(ANSI, "").trim();
    r.structured = pick("structured_output", "structuredOutput") ?? null;
    const session = pick("session_id", "conversation_id", "conversationId");
    r.sessionId = typeof session === "string" ? session : null;
    if (!r.ok) r.error = String(text ?? "agy reported an error").slice(0, 2000);
    return r;
  };
}
