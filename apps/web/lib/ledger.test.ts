import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { readAutonomy } from "@questline/planner/autonomy";
import { loadLedger, parseLedgerWindow, summarizeLedger } from "./ledger";

const now = new Date("2026-12-11T12:00:00Z");

describe("parseLedgerWindow", () => {
  it("accepts 7, 30, 90 and defaults to 30", () => {
    expect(parseLedgerWindow("7")).toBe(7);
    expect(parseLedgerWindow("30")).toBe(30);
    expect(parseLedgerWindow("90")).toBe(90);
    expect(parseLedgerWindow("14")).toBe(30);
    expect(parseLedgerWindow(null)).toBe(30);
  });
});

describe("summarizeLedger", () => {
  it("computes acceptance per job and area, usage per accepted change, accuracy, and overrides", () => {
    const summary = summarizeLedger({
      days: 30,
      now,
      autonomy: readAutonomy({}),
      runs: [
        {
          id: "r1",
          job: "nightly_plan",
          provider: "claude",
          model: "claude-sonnet-5-5",
          effort: "high",
          outcome: "OK",
          weekPctBefore: 10.0,
          weekPctAfter: 11.2,
          costUsdEstimate: 0.12,
          inputTokens: 1000,
          outputTokens: 500,
          durationMs: 4000,
          queuedAt: new Date("2026-12-10T03:05:00Z"),
        },
        {
          id: "r2",
          job: "quick_add",
          provider: "claude",
          model: "claude-haiku-5-5",
          effort: "low",
          outcome: "OK",
          weekPctBefore: 11.2,
          weekPctAfter: 11.4,
          costUsdEstimate: 0.02,
          inputTokens: 400,
          outputTokens: 100,
          durationMs: 1200,
          queuedAt: new Date("2026-12-10T10:00:00Z"),
        },
      ],
      proposals: [
        // 3 goals applied, 1 undone -> 2 accepted, 1 rejected + 1 override
        {
          id: "p1",
          area: "planner",
          status: "APPLIED",
          autonomy: 2,
          createdAt: new Date("2026-12-10T03:05:00Z"),
          decidedAt: new Date("2026-12-10T03:05:00Z"),
          aiRun: { id: "r1", job: "nightly_plan" },
          ops: {
            kind: "block_goals",
            reason: "Today's block goals",
            changes: [
              { op: "set_block_goal", blockId: "b1" },
              { op: "set_block_goal", blockId: "b2" },
              { op: "set_block_goal", blockId: "b3" },
            ],
            applied: [0, 1, 2],
            undone: [1],
          },
        },
        // Rejected quick_add proposal with written reason
        {
          id: "p2",
          area: "game:mw4",
          status: "REJECTED",
          autonomy: 1,
          createdAt: new Date("2026-12-10T10:01:00Z"),
          decidedAt: new Date("2026-12-10T10:05:00Z"),
          aiRun: { id: "r2", job: "quick_add" },
          ops: {
            kind: "changes",
            reason: "Add SMG grind",
            changes: [{ op: "create_task", task: { title: "SMG gold" } }],
            decision: { reason: "MW4 is on standby" },
          },
        },
      ],
      blocks: [
        {
          startsAt: new Date("2026-12-09T18:00:00Z"),
          endsAt: new Date("2026-12-09T19:00:00Z"),
          status: "DONE",
          doneMin: 55,
          task: {
            id: "t1",
            title: "Story",
            gameKey: "gta6",
            project: null,
            estimateMin: 60,
            status: "DONE",
          },
        },
        {
          startsAt: new Date("2026-12-10T18:00:00Z"),
          endsAt: new Date("2026-12-10T19:30:00Z"),
          status: "DONE",
          doneMin: 90,
          task: {
            id: "t2",
            title: "Side quest",
            gameKey: "gta6",
            project: null,
            estimateMin: 45,
            status: "DONE",
          },
        },
      ],
      paceSnapshots: [
        { series: "pace:game:gta6", value: 1.38, at: new Date("2026-12-10T03:10:00Z") },
        { series: "pace:__run", value: 1, at: new Date("2026-12-10T03:10:00Z") },
      ],
    });

    expect(summary.totals).toMatchObject({
      runs: 2,
      accepted: 2,
      rejected: 2,
      weekPct: 1.4,
      accuracyPct: 50,
      accuracyTasks: 2,
      overrides: 2,
    });
    expect(summary.totals.rate).toBeCloseTo(0.5, 4);
    expect(summary.totals.weekPctPerAccepted).toBeCloseTo(0.7, 4);

    const nightly = summary.byJob.find((j) => j.job === "nightly_plan")!;
    expect(nightly.accepted).toBe(2);
    expect(nightly.rejected).toBe(1);
    expect(nightly.weekPctPerAccepted).toBeCloseTo(0.6, 4);

    expect(summary.byArea.map((a) => [a.area, a.accepted, a.rejected, a.level])).toEqual([
      ["planner", 2, 1, 2],
      ["game:mw4", 0, 1, 1],
    ]);

    expect(summary.accuracy[0]).toMatchObject({
      area: "game:gta6",
      tasks: 2,
      within25: 1,
      accuracyPct: 50,
      estimatedMin: 105,
      actualMin: 145,
    });

    expect(summary.paces).toEqual([
      {
        key: "game:gta6",
        label: "GTA 6",
        ratio: 1.38,
        at: "2026-12-10T03:10:00.000Z",
      },
    ]);

    expect(summary.overrides[0]).toMatchObject({
      id: "p2",
      kind: "rejected",
      userReason: "MW4 is on standby",
    });
    expect(summary.overrides[1]).toMatchObject({
      id: "p1",
      kind: "undone",
      userReason: "Undone after apply",
    });
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("ledger against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  const tag = `ledger-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "Ledger A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "Ledger B" } })).id;

    const run = await admin.aiRun.create({
      data: {
        accountId: a,
        job: "nightly_plan",
        trigger: "schedule",
        provider: "claude",
        model: "claude-sonnet-5-5",
        effort: "high",
        outcome: "OK",
        weekPctBefore: 5,
        weekPctAfter: 5.5,
        costUsdEstimate: 0.05,
        inputTokens: 500,
        outputTokens: 200,
        // Inside the window that ends at the test's fixed `now`, whatever the real clock says.
        queuedAt: new Date(now.getTime() - 3_600_000),
      },
    });
    await admin.proposal.create({
      data: {
        accountId: a,
        aiRunId: run.id,
        area: "planner",
        status: "REJECTED",
        autonomy: 1,
        createdAt: new Date(now.getTime() - 3_600_000),
        decidedAt: now,
        ops: {
          kind: "changes",
          reason: "Add block goal",
          changes: [{ op: "set_block_goal", blockId: "b1" }],
          decision: { reason: "Too vague" },
        },
      },
    });
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.proposal.deleteMany({ where: { accountId: id } });
      await admin.aiRun.deleteMany({ where: { accountId: id } });
      await admin.metricSnapshot.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("isolates ledger reads per account via RLS", async () => {
    const ledA = await loadLedger(db, a, 30, now);
    const ledB = await loadLedger(db, b, 30, now);

    expect(ledA.totals.runs).toBe(1);
    expect(ledA.totals.rejected).toBe(1);
    expect(ledA.overrides[0]?.userReason).toBe("Too vague");

    expect(ledB.totals.runs).toBe(0);
    expect(ledB.overrides).toEqual([]);
  });
});
