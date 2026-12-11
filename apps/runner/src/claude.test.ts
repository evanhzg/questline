import { describe, expect, it } from "vitest";
import { parseAgyOutput } from "./agy";
import { ClaudeStream, claudeArgs } from "./claude";
import { childEnv, type ProviderRequest } from "./provider";

const req = (o: Partial<ProviderRequest> = {}): ProviderRequest => ({
  runId: "run1",
  model: "claude-haiku-5-5",
  effort: "low",
  prompt: "hi",
  schema: '{"type":"object"}',
  mcpConfigPath: "/w/run-run1.mcp.json",
  mcpTools: ["get_profile", "list_tasks"],
  builtinTools: [],
  maxTurns: 6,
  maxBudgetUsd: 0.25,
  timeoutMs: 60_000,
  cwd: "/w",
  ...o,
});

describe("claudeArgs", () => {
  it("pins the model and effort, never uses --bare, and allows only the job's tools", () => {
    const args = claudeArgs(req());
    expect(args).not.toContain("--bare");
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual([
      "--model",
      "claude-haiku-5-5",
    ]);
    expect(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2)).toEqual([
      "--effort",
      "low",
    ]);
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe(
      "mcp__questline__get_profile,mcp__questline__list_tasks",
    );
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--mcp-config") + 1]).toBe("/w/run-run1.mcp.json");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
  });

  it("refuses a model outside the pinned three", () => {
    expect(() => claudeArgs(req({ model: "claude-fable-5-2" }))).toThrow(/not pinned/);
    expect(() => claudeArgs(req({ model: null }))).toThrow(/not pinned/);
  });
});

const init = { type: "system", subtype: "init", session_id: "s1", apiKeySource: "none" };
const limits = (status = "allowed", five = 0.14, week = 0.64) => ({
  type: "rate_limit_event",
  rate_limit_info: {
    status,
    rateLimitType: "five_hour",
    resetsAt: 1796673600,
    unifiedWindows: {
      five_hour: { utilization: five, resetsAt: 1796673600, status },
      seven_day: { utilization: week, resetsAt: 1796832000, status: "allowed" },
    },
  },
});
const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  session_id: "s1",
  result: '{"n":7}',
  structured_output: { n: 7 },
  num_turns: 2,
  total_cost_usd: 0.0007,
  usage: {
    input_tokens: 2,
    output_tokens: 51,
    cache_read_input_tokens: 1078,
    cache_creation_input_tokens: 3266,
  },
};
const feed = (...msgs: object[]) => {
  const s = new ClaudeStream();
  for (const m of msgs) s.line(JSON.stringify(m));
  s.line("not json");
  return s;
};
const done = { code: 0, stderr: "", stopped: null, durationMs: 1800 };

describe("ClaudeStream", () => {
  it("reads the result, the tool calls and both usage windows", () => {
    const s = feed(
      init,
      { type: "assistant", message: { content: [{ type: "tool_use" }, { type: "text" }] } },
      limits(),
      result,
    );
    const r = s.finish(done);
    expect(r).toMatchObject({
      ok: true,
      sessionId: "s1",
      structured: { n: 7 },
      inputTokens: 2,
      outputTokens: 51,
      cacheReadTokens: 1078,
      cacheWriteTokens: 3266,
      costUsd: 0.0007,
      numTurns: 2,
      toolCalls: 1,
      durationMs: 1800,
      rateLimited: false,
      error: null,
    });
    expect(r.limits).toEqual({
      fiveHourPct: 14,
      fiveHourResetsAt: new Date(1796673600 * 1000),
      weekPct: 64,
      weekResetsAt: new Date(1796832000 * 1000),
      rejectedUntil: null,
    });
  });

  it("flags a refused window with its reset time", () => {
    const r = feed(init, limits("rejected", 1, 0.7), {
      ...result,
      subtype: "error_during_execution",
      is_error: true,
      result: "limit reached",
    }).finish(done);
    expect(r.ok).toBe(false);
    expect(r.rateLimited).toBe(true);
    expect(r.limits?.rejectedUntil).toEqual(new Date(1796673600 * 1000));
    expect(r.error).toContain("limit reached");
  });

  it("stops a run that would bill an API key instead of the plan", () => {
    const s = feed({ ...init, apiKeySource: "ANTHROPIC_API_KEY" });
    expect(s.abort).toMatch(/API key/);
  });

  it("stops a friend's key run that would use anything but their key (7.5)", () => {
    const key = (source: string) => {
      const s = new ClaudeStream("key");
      s.line(JSON.stringify({ ...init, apiKeySource: source }));
      return s.abort;
    };
    expect(key("ANTHROPIC_API_KEY")).toBeNull();
    expect(key("none")).toMatch(/would not use the friend's API key/);
    expect(key("/login managed key")).toMatch(/would not use/);
  });

  it("fails when claude exits without a result or is stopped", () => {
    expect(feed(init).finish({ ...done, code: 1, stderr: "not logged in" }).error).toContain(
      "not logged in",
    );
    expect(feed(init, result).finish({ ...done, stopped: "timed out after 60 s" })).toMatchObject({
      ok: false,
      error: "timed out after 60 s",
      failure: null,
    });
  });

  it("tells a missing sign-in from a limit and from other failures (4.2)", () => {
    const failed = (text: string) => ({
      ...result,
      subtype: "success",
      is_error: true,
      result: text,
    });
    expect(feed(init, failed("Not logged in · Please run /login")).finish(done).failure).toBe(
      "auth",
    );
    expect(feed(init).finish({ ...done, code: 1, stderr: "Invalid API key" }).failure).toBe("auth");
    expect(
      feed(init, limits("rejected", 1, 0.7), failed("limit reached")).finish(done).failure,
    ).toBe("quota");
    expect(feed(init, failed("the model broke")).finish(done).failure).toBe("other");
    expect(feed(init, result).finish(done).failure).toBeNull();
  });
});

describe("childEnv", () => {
  it("passes what the CLI needs and drops secrets and API keys", () => {
    const env = childEnv({
      PATH: "/bin",
      HOME: "/var/lib/questline",
      XDG_CONFIG_HOME: "/x",
      DATABASE_URL: "postgres://secret",
      APP_DATABASE_URL: "postgres://secret",
      SESSION_SECRET: "s",
      RUNNER_MCP_TOKEN: "qlt_x",
      ANTHROPIC_API_KEY: "not-a-real-key",
    });
    expect(env).toEqual({ PATH: "/bin", HOME: "/var/lib/questline", XDG_CONFIG_HOME: "/x" });
  });
});

// The not-signed-in result, as agy 1.5.24 printed it on the VPS.
const AUTH_FAIL =
  '{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}';

describe("parseAgyOutput", () => {
  it("takes the last JSON line as the result and reads the AGY_ERROR line", () => {
    const raw =
      "\x1b[2KWaiting for authentication (timeout 60s)...\r\n" +
      'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","code":429}\r\n' +
      AUTH_FAIL +
      "\r\n";
    const { result, agyError } = parseAgyOutput(raw);
    expect(result).toMatchObject({ status: "ERROR", error: "authentication failed or timed out" });
    expect(agyError).toEqual({ status: "RESOURCE_EXHAUSTED", code: 429 });
    expect(parseAgyOutput("plain text only")).toEqual({ result: null, agyError: null });
  });
});
