import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import {
  asEvolutionOps,
  decideEvolution,
  isEvolutionProposal,
  pendingEvolution,
  scanEvolutionSignals,
} from "./evolution-store";
import { EVOLUTION_KIND } from "./evolution";
import { readSettings } from "./settings";

describe("evolution ops helpers", () => {
  it("recognizes valid evolution ops and rejects malformed values", () => {
    expect(isEvolutionProposal({ kind: EVOLUTION_KIND })).toBe(true);
    expect(isEvolutionProposal({ kind: "builds" })).toBe(false);
    expect(isEvolutionProposal(null)).toBe(false);

    expect(
      asEvolutionOps({
        kind: EVOLUTION_KIND,
        signal: "fatigue",
        title: "Fatigue",
        reason: "Short sessions",
        evidence: { summary: "s", metrics: [], windowDays: 7, subjectKey: "fatigue:planner" },
        action: { op: "tune_planner", before: {}, after: { mode: "spread" } },
      }),
    ).not.toBeNull();
    expect(asEvolutionOps({ kind: EVOLUTION_KIND, signal: "unknown" })).toBeNull();
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/planner test
describe.skipIf(!process.env.DATABASE_URL)("evolution signals against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  let dueTaskId: string;
  const tag = `evo-${Date.now()}`;
  const now = new Date("2026-12-11T03:15:00Z");
  const daysAgo = (d: number, hourUtc = 18) => new Date(Date.UTC(2026, 11, 11 - d, hourUtc, 0, 0));

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (
      await admin.account.create({
        data: { steamId: `${tag}-a`, displayName: "Evo A", timezone: "Europe/Paris" },
      })
    ).id;
    b = (
      await admin.account.create({
        data: { steamId: `${tag}-b`, displayName: "Evo B", timezone: "Europe/Paris" },
      })
    ).id;

    // Plateau data on cs2:adr
    await admin.metricSnapshot.createMany({
      data: [
        { accountId: a, series: "cs2:adr", value: 75.5, at: daysAgo(13) },
        { accountId: a, series: "cs2:adr", value: 76.0, at: daysAgo(9) },
        { accountId: a, series: "cs2:adr", value: 75.8, at: daysAgo(5) },
        { accountId: a, series: "cs2:adr", value: 76.2, at: daysAgo(1) },
      ],
    });
    // Practice + Fatigue + Drift sessions
    await admin.playSession.createMany({
      data: [
        // Prior longer sessions
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(18, 18),
          endedAt: new Date(daysAgo(18, 18).getTime() + 90 * 60_000),
          detectedBy: "manual",
        },
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(14, 18),
          endedAt: new Date(daysAgo(14, 18).getTime() + 85 * 60_000),
          detectedBy: "manual",
        },
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(10, 18),
          endedAt: new Date(daysAgo(10, 18).getTime() + 90 * 60_000),
          detectedBy: "manual",
        },
        // Recent shorter late sessions in untracked game "cs2"
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(5, 22),
          endedAt: new Date(daysAgo(5, 22).getTime() + 45 * 60_000),
          detectedBy: "manual",
        },
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(3, 22),
          endedAt: new Date(daysAgo(3, 22).getTime() + 45 * 60_000),
          detectedBy: "manual",
        },
        {
          accountId: a,
          gameKey: "cs2",
          startedAt: daysAgo(1, 22),
          endedAt: new Date(daysAgo(1, 22).getTime() + 45 * 60_000),
          detectedBy: "manual",
        },
      ],
    });

    // Open tracked task in gta6 (so cs2 is untracked -> Drift!)
    dueTaskId = (
      await admin.task.create({
        data: {
          accountId: a,
          title: "GTA 6 story push",
          gameKey: "gta6",
          estimateMin: 60,
          priority: 1,
          dueAt: new Date(now.getTime() + 10 * 86_400_000),
        },
      })
    ).id;

    // 3 skipped blocks on dueTaskId in last 7 days -> triggers Fatigue alongside late/short sessions!
    const dp = await admin.dayPlan.create({
      data: { accountId: a, day: new Date("2026-12-09T00:00:00Z") },
    });
    await admin.block.createMany({
      data: [
        {
          dayPlanId: dp.id,
          taskId: dueTaskId,
          kind: "GTA 6",
          startsAt: daysAgo(4, 18),
          endsAt: daysAgo(4, 19),
          status: "SKIPPED",
        },
        {
          dayPlanId: dp.id,
          taskId: dueTaskId,
          kind: "GTA 6",
          startsAt: daysAgo(3, 18),
          endsAt: daysAgo(3, 19),
          status: "SKIPPED",
        },
        {
          dayPlanId: dp.id,
          taskId: dueTaskId,
          kind: "GTA 6",
          startsAt: daysAgo(2, 18),
          endsAt: daysAgo(2, 19),
          status: "SKIPPED",
        },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.proposal.deleteMany({ where: { accountId: id } });
      await admin.revision.deleteMany({ where: { accountId: id } });
      await admin.dayPlan.deleteMany({ where: { accountId: id } });
      await admin.task.deleteMany({ where: { accountId: id } });
      await admin.playSession.deleteMany({ where: { accountId: id } });
      await admin.metricSnapshot.deleteMany({ where: { accountId: id } });
      await admin.availabilityRule.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("scans, deduplicates on second scan, isolates by account, and applies decisions", async () => {
    const first = await scanEvolutionSignals(db, a, now);
    expect(first.created).toBeGreaterThanOrEqual(2);

    // Second scan right after creates nothing (deduped by PENDING).
    const second = await scanEvolutionSignals(db, a, now);
    expect(second.created).toBe(0);
    expect(second.skippedCooldown).toBeGreaterThanOrEqual(2);

    // RLS: account B sees none of account A's proposals.
    expect(await pendingEvolution(db, b)).toEqual([]);

    const waiting = await pendingEvolution(db, a);
    const fatigue = waiting.find((p) => p.signal === "fatigue");
    const drift = waiting.find((p) => p.signal === "drift");
    expect(fatigue).toBeDefined();
    expect(drift).toBeDefined();

    // Account B cannot decide A's proposal.
    expect(await decideEvolution(db, b, fatigue!.id, { action: "accept" }, now)).toBeNull();

    // Apply Fatigue -> updates Account.planner & writes Revision.
    const appliedFatigue = await decideEvolution(db, a, fatigue!.id, { action: "accept" }, now);
    expect(appliedFatigue).not.toBeNull();
    expect(appliedFatigue).not.toBe("invalid");
    const planner = await asAccount(db, a, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: a }, select: { planner: true } }),
    );
    expect(readSettings(planner.planner).mode).toBe("spread");

    // Double-tap returns null.
    expect(await decideEvolution(db, a, fatigue!.id, { action: "accept" }, now)).toBeNull();

    // Apply Drift with add_goal -> creates Task & Revision.
    const appliedDrift = await decideEvolution(
      db,
      a,
      drift!.id,
      { action: "add_goal", title: "Play 2 FACEIT matches" },
      now,
    );
    expect(appliedDrift).toMatchObject({ status: "APPLIED", choice: "add_goal" });
    if (appliedDrift && appliedDrift !== "invalid") {
      expect(appliedDrift.createdTaskId).toBeTruthy();
    }
  });
});
