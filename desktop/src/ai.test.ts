import { describe, expect, it } from "vitest";
import { emptyResult } from "@questline/runner/provider";
import { aiTick, POLL_MS, REFUSED_POLL_MS, waitReason, type AiDeps, type AiState } from "./ai";

const now = new Date("2026-12-11T12:00:00Z");
const later = new Date("2026-12-11T15:00:00Z");
const earlier = new Date("2026-12-11T10:00:00Z");
const limits = (fiveHourPct: number, weekPct: number, resets = later) => ({
  fiveHourPct,
  fiveHourResetsAt: resets,
  weekPct,
  weekResetsAt: resets,
  rejectedUntil: null,
});

describe("their own use comes first", () => {
  it("waits above 80% of the 5-hour window or 70% of the week, until the window resets", () => {
    expect(waitReason(null, now)).toBeNull();
    expect(waitReason(limits(79, 69), now)).toBeNull();
    expect(waitReason(limits(80, 10), now)).toMatch(/5-hour/);
    expect(waitReason(limits(10, 70), now)).toMatch(/week/);
    expect(waitReason(limits(95, 95, earlier), now)).toBeNull();
  });
});

describe("one look", () => {
  const run = {
    id: "r1",
    job: "ping",
    input: {},
    provider: "claude" as const,
    model: "claude-haiku-5-5",
    effort: "low",
    mcp: { url: "https://q.test/mcp", token: "qlt_x" },
  };
  const fake = (claim: Awaited<ReturnType<AiDeps["claim"]>>) => {
    const log: string[] = [];
    const finished: { runId: string; body: Record<string, unknown> }[] = [];
    const executed: unknown[] = [];
    const claimed: string[][] = [];
    const deps: AiDeps = {
      available: ["claude", "gemini"],
      claim: async (p) => {
        claimed.push(p);
        return claim;
      },
      finish: async (runId, body) => void finished.push({ runId, body: body as never }),
      execute: async (req) => {
        executed.push(req);
        return {
          ...emptyResult(),
          ok: true,
          structured: { ok: true },
          costUsd: 0,
          limits: limits(42, 75),
        };
      },
      say: (m) => void log.push(m),
      now: () => now,
    };
    return { deps, log, finished, executed, claimed };
  };

  it("runs the job with the run's MCP token and reports it", async () => {
    const f = fake({ run });
    const state: AiState = { limits: null, refused: null };
    expect(await aiTick(f.deps, state)).toBe(0);
    expect(f.executed[0]).toMatchObject({
      runId: "r1",
      provider: "claude",
      model: "claude-haiku-5-5",
      mcp: run.mcp,
    });
    expect(f.finished[0]).toMatchObject({
      runId: "r1",
      body: { ok: true, result: { ok: true }, weekPct: 75 },
    });
    // The week is now at 75%: Claude Code rests, and only Antigravity is offered.
    expect(state.limits?.weekPct).toBe(75);
    await aiTick(f.deps, state);
    expect(f.claimed[1]).toEqual(["gemini"]);
    // With Antigravity out of quota too, the agent waits without asking.
    state.geminiRestUntil = later;
    expect(await aiTick(f.deps, state)).toBe(POLL_MS * 4);
    expect(f.claimed).toHaveLength(2);
  });

  it("says a refusal once and asks again later", async () => {
    const f = fake({ error: "Your AI is not set to My plan, on my PC" });
    const state: AiState = { limits: null, refused: null };
    expect(await aiTick(f.deps, state)).toBe(REFUSED_POLL_MS);
    expect(await aiTick(f.deps, state)).toBe(REFUSED_POLL_MS);
    expect(f.log).toHaveLength(1);
  });

  it("reports a job it does not know instead of leaving it running", async () => {
    const f = fake({ run: { ...run, job: "future_job" } });
    await aiTick(f.deps, { limits: null, refused: null });
    expect(f.executed).toHaveLength(0);
    expect(f.finished[0]!.body).toMatchObject({ ok: false });
    expect(String(f.finished[0]!.body.error)).toMatch(/update it/);
  });
});
