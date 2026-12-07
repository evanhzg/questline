import { mkdtemp, rm, stat } from "node:fs/promises";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecRequest, Executor } from "./exec";
import { emptyResult } from "./provider";
import { executorInfo, remoteExecutor, serveExecutor } from "./remote";

let dir: string;
let socket: string;
let server: Server | null = null;

const job: ExecRequest = {
  runId: "run1",
  provider: "gemini",
  model: null,
  effort: "low",
  prompt: "hi",
  schema: null,
  mcpTools: ["get_profile"],
  builtinTools: [],
  maxTurns: 6,
  maxBudgetUsd: 0.25,
  timeoutMs: 20_000,
  mcp: { url: "http://127.0.0.1:3801/mcp", token: "qlt_x" },
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ql-exec-"));
  socket = join(dir, "executor.sock");
});
afterEach(async () => {
  await new Promise((r) => (server ? server.close(r) : r(null)));
  server = null;
  await rm(dir, { recursive: true, force: true });
});

describe("AI executor over a Unix socket", () => {
  it("runs a job and returns its result, with dates intact; the socket is owner and group only", async () => {
    let seen: ExecRequest | null = null;
    const executor: Executor = async (req) => {
      seen = req;
      const r = emptyResult();
      r.ok = true;
      r.structured = { n: 1 };
      r.limits = {
        fiveHourPct: 10,
        fiveHourResetsAt: new Date("2026-12-07T20:00:00Z"),
        weekPct: 60,
        weekResetsAt: new Date("2026-12-09T16:00:00Z"),
        rejectedUntil: null,
      };
      return r;
    };
    server = await serveExecutor(socket, executor, { gemini: true });
    expect((await stat(socket)).mode & 0o777).toBe(0o660);
    expect(await executorInfo(socket)).toEqual({ gemini: true });

    const r = await remoteExecutor(socket)(job);
    expect(seen).toEqual(job);
    expect(r).toMatchObject({ ok: true, structured: { n: 1 } });
    expect(r.limits!.weekResetsAt).toEqual(new Date("2026-12-09T16:00:00Z"));
    expect(r.limits!.rejectedUntil).toBeNull();
  });

  it("stops the AI process when the runner goes away, and runs one job at a time", async () => {
    let aborted = false;
    let release: () => void = () => {};
    const executor: Executor = (_req, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          resolve(emptyResult("cancelled"));
        });
        release = () => resolve(emptyResult());
      });
    server = await serveExecutor(socket, executor, { gemini: false });

    // A runner that sends a job, then disappears.
    const gone = request({ socketPath: socket, method: "POST", path: "/run" });
    gone.on("error", () => {});
    gone.end(JSON.stringify(job));
    await new Promise((r) => setTimeout(r, 100));
    await expect(remoteExecutor(socket)(job)).rejects.toThrow(/already running/);
    gone.destroy();
    await new Promise((r) => setTimeout(r, 100));
    expect(aborted).toBe(true);
    release();
  });

  it("says plainly when the executor is not there", async () => {
    await expect(executorInfo(join(dir, "missing.sock"))).rejects.toThrow(/unreachable/);
  });
});
