import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agyProvider } from "./agy";
import type { ProviderRequest } from "./provider";

/**
 * Runs the real `script` pseudo-terminal around a fake agy that prints what agy 1.5 prints,
 * and records the arguments it got.
 */
let dir: string;
const fake = async (name: string, body: string) => {
  const path = join(dir, name);
  await writeFile(path, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/${name}.args"\n${body}\n`);
  await chmod(path, 0o755);
  return path;
};
const req = (o: Partial<ProviderRequest> = {}): ProviderRequest => ({
  runId: "run1",
  model: null,
  effort: "low",
  prompt: `Say "hi" and it's $HOME`,
  schema: '{"type":"object","properties":{"n":{"type":"integer"}}}',
  mcpConfigPath: null,
  mcpTools: [],
  builtinTools: [],
  maxTurns: 6,
  maxBudgetUsd: 0.25,
  timeoutMs: 20_000,
  cwd: dir,
  ...o,
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ql-agy-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe.skipIf(process.platform !== "linux")("agyProvider through a pseudo-terminal", () => {
  it("reads a successful run and its structured result, passing the prompt untouched", async () => {
    const bin = await fake(
      "ok",
      `echo 'Thinking...'\necho '{"conversation_id":"c1","status":"SUCCESS","response":"{\\"n\\":7}","error":"","num_turns":2,"usage":{"input_tokens":12,"output_tokens":5,"cache_read_tokens":3},"finished_reason":"stop"}'`,
    );
    const r = await agyProvider(bin)(req());
    expect(r).toMatchObject({
      ok: true,
      sessionId: "c1",
      structured: { n: 7 },
      numTurns: 2,
      inputTokens: 12,
      outputTokens: 5,
      cacheReadTokens: 3,
      error: null,
      failure: null,
    });
    const args = (await readFile(join(dir, "ok.args"), "utf8")).split("\n");
    expect(args[args.indexOf("-p") + 1]).toBe(`Say "hi" and it's $HOME`);
    expect(args).toContain("--sandbox");
    expect(args).toContain("--disable-slash-commands");
    expect(args[args.indexOf("--effort") + 1]).toBe("low");
    expect(args[args.indexOf("--json-schema") + 1]).toContain('"integer"');
    expect(args).not.toContain("--model");
  });

  it("fails a SUCCESS without the structured result, as when a tool was refused", async () => {
    const bin = await fake(
      "refused",
      `echo '{"conversation_id":"c3","status":"SUCCESS","response":"I am blocked from calling the tool.","error":"","num_turns":1,"usage":{},"finished_reason":"stop"}'`,
    );
    const r = await agyProvider(bin)(req());
    expect(r).toMatchObject({ ok: false, failure: "other", structured: null });
    expect(r.error).toContain("no structured result");
  });

  it("tells a missing sign-in from a quota stop", async () => {
    const auth = await fake(
      "auth",
      `echo 'Authentication required. Please visit the URL to log in:'\necho '{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","num_turns":0,"usage":{},"finished_reason":"error"}'\nexit 1`,
    );
    expect(await agyProvider(auth)(req())).toMatchObject({ ok: false, failure: "auth" });

    const quota = await fake(
      "quota",
      `echo 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","code":429,"retryable":false}' >&2\necho '{"conversation_id":"c2","status":"ERROR","response":"","error":"You have exhausted your quota on this model.","num_turns":1,"usage":{},"finished_reason":"error"}'\nexit 3`,
    );
    const r = await agyProvider(quota, "gemini-test")(req());
    expect(r).toMatchObject({ ok: false, failure: "quota" });
    expect(r.error).toContain("exhausted your quota");
    const args = (await readFile(join(dir, "quota.args"), "utf8")).split("\n");
    expect(args[args.indexOf("--model") + 1]).toBe("gemini-test");
  });
});
