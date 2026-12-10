import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_AI_SETTINGS } from "@questline/ai";
import { createDb, type Db } from "@questline/db";
import { ApprovalError, aiJobs, approvalView, decideApproval, loadAi } from "./ai";

describe("aiJobs", () => {
  it("lists the jobs the runner can run, with the plan's model and effort", () => {
    expect(aiJobs()).toEqual([
      expect.objectContaining({
        job: "ping",
        label: "Connection test",
        provider: "claude",
        tableModel: "haiku",
        tableEffort: "low",
        alwaysAsk: false,
      }),
      expect.objectContaining({
        job: "ask",
        label: "Quick answer",
        provider: "claude",
        tableModel: "haiku",
        tableEffort: "low",
      }),
      expect.objectContaining({
        job: "nightly_plan",
        label: "Nightly goals",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "high",
      }),
      expect.objectContaining({ job: "translate", label: "Quest translation" }),
      expect.objectContaining({
        job: "walkthrough",
        label: "Walkthrough notes",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "medium",
      }),
      expect.objectContaining({
        job: "builds",
        label: "Builds library",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "medium",
      }),
      expect.objectContaining({
        job: "tailor",
        label: "Tailored walkthrough",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "medium",
      }),
      expect.objectContaining({
        job: "structure",
        label: "3D models of builds",
        provider: "claude",
        tableModel: "sonnet",
        tableEffort: "medium",
      }),
    ]);
  });
});

describe("approvalView", () => {
  const run = {
    id: "r1",
    job: "nightly_plan",
    queuedAt: new Date("2026-12-09T02:00:00Z"),
    mode: "normal",
    note: "estimated at 4% of the week",
  };

  it("shows the route the run would take and its cheaper option", () => {
    expect(approvalView(DEFAULT_AI_SETTINGS, run)).toEqual({
      id: "r1",
      job: "nightly_plan",
      label: "Nightly goals",
      queuedAt: "2026-12-09T02:00:00.000Z",
      route: "Sonnet 5.5 at high",
      lighter: "Sonnet 5.5 at medium",
      note: "estimated at 4% of the week",
    });
  });

  it("follows the owner's model, and offers no cheaper option in lean mode", () => {
    const settings = {
      ...DEFAULT_AI_SETTINGS,
      jobs: { nightly_plan: { off: false, model: "opus" as const, effort: null } },
    };
    expect(approvalView(settings, run)).toMatchObject({
      route: "Opus 5.5 at high",
      lighter: "Sonnet 5.5 at medium",
    });
    expect(approvalView(DEFAULT_AI_SETTINGS, { ...run, mode: "lean" })).toMatchObject({
      route: "Sonnet 5.5 at medium",
      lighter: null,
    });
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("approvals against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a: string;
  let b: string;
  const tag = `test-${Date.now()}`;
  const now = new Date();

  const waiting = (accountId: string) =>
    admin.aiRun.create({
      data: {
        accountId,
        job: "nightly_plan",
        trigger: "schedule",
        provider: "claude",
        model: "claude-sonnet-5-5",
        effort: "high",
        mode: "normal",
        note: "estimated at 4% of the week",
        outcome: "AWAITING_APPROVAL",
      },
    });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  });

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.aiRun.deleteMany({ where: { accountId: id } });
      await admin.usageReading.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
  });

  it("lists a run waiting for its own account only, and only that account can answer it", async () => {
    const run = await waiting(a);
    expect((await loadAi(db, a)).approvals.map((x) => x.id)).toEqual([run.id]);
    expect((await loadAi(db, b)).approvals).toEqual([]);
    expect(await decideApproval(db, b, run.id, "approve")).toBe(false);
    expect(await decideApproval(db, a, run.id, "lighter", now)).toBe(true);
    expect(await admin.aiRun.findUnique({ where: { id: run.id } })).toMatchObject({
      outcome: "QUEUED",
      lighter: true,
      approvedAt: now,
    });
    // Answered once: it no longer waits.
    expect(await decideApproval(db, a, run.id, "cancel")).toBe(false);
  });

  it("moves a run after the weekly reset only once the reset is known, and cancels", async () => {
    const run = await waiting(a);
    await expect(decideApproval(db, a, run.id, "later", now)).rejects.toThrow(ApprovalError);
    const weekResetsAt = new Date(now.getTime() + 2 * 24 * 3_600_000);
    await admin.usageReading.create({
      data: {
        accountId: a,
        source: "manual",
        readAt: now,
        fiveHourPct: 10,
        fiveHourResetsAt: new Date(now.getTime() + 3_600_000),
        weekPct: 30,
        weekResetsAt,
      },
    });
    expect(await decideApproval(db, a, run.id, "later", now)).toBe(true);
    expect(await admin.aiRun.findUnique({ where: { id: run.id } })).toMatchObject({
      outcome: "QUEUED",
      lighter: false,
      notBefore: weekResetsAt,
    });
    const other = await waiting(a);
    expect(await decideApproval(db, a, other.id, "cancel", now)).toBe(true);
    expect((await admin.aiRun.findUnique({ where: { id: other.id } }))?.outcome).toBe("CANCELLED");
  });
});
