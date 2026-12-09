import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import { aiGoalBlocks, applyBlockGoals, revertBlockGoal, scheduleFor } from "./goals";
import { packPlan } from "./store";

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/planner test
describe.skipIf(!process.env.DATABASE_URL)("block goals against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let task: string;
  const tag = `goals-${Date.now()}`;
  // Wednesday 2026-12-09, 13:00 in Paris; the free evening is 19:00-21:00.
  const now = new Date("2026-12-09T12:00:00Z");
  const later = (min: number) => new Date(now.getTime() + min * 60_000);
  const DAY = "2026-12-09";
  const goal = (blockId: string, n = 1) => ({
    blockId,
    goal: `Chapter 4, mission ${n}`,
    successCriterion: `Mission ${n} passed`,
    checkIn: `Did mission ${n} pass?`,
  });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (
      await admin.account.create({
        data: { steamId: `${tag}-a`, displayName: "A", timezone: "Europe/Paris" },
      })
    ).id;
    // Wednesdays free 19:00-21:00 only.
    await admin.availabilityRule.createMany({
      data: [
        { accountId: a, weekday: 2, startMin: 0, endMin: 19 * 60, kind: "busy" },
        { accountId: a, weekday: 2, startMin: 21 * 60, endMin: 24 * 60, kind: "busy" },
      ],
    });
    task = (
      await admin.task.create({
        data: { accountId: a, title: "Story", gameKey: "gta6", estimateMin: 60 },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    await admin.proposal.deleteMany({ where: { accountId: a } });
    await admin.revision.deleteMany({ where: { accountId: a } });
    await admin.dayPlan.deleteMany({ where: { accountId: a } });
    await admin.task.deleteMany({ where: { accountId: a } });
    await admin.availabilityRule.deleteMany({ where: { accountId: a } });
    await admin.account.delete({ where: { id: a } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  const theBlock = async () => (await scheduleFor(db, a, DAY))!.blocks[0]!;

  it("applies a goal, keeps it through a re-plan, and undoes it", async () => {
    await packPlan(db, a, now);
    const b = await theBlock();
    expect([b.start, b.end, b.goal]).toEqual(["19:00", "20:00", "Story"]);

    const r = await applyBlockGoals(
      db,
      a,
      { reason: "r", goals: [goal(b.blockId)], runId: null },
      now,
    );
    expect(r.applied).toBe(1);
    expect(await asAccount(db, a, (tx) => aiGoalBlocks(tx, a, [b.blockId]))).toEqual(
      new Set([b.blockId]),
    );

    // The Plan button later the same day: the same block, so the same goal.
    await packPlan(db, a, later(30));
    expect((await theBlock()).goal).toBe("Chapter 4, mission 1");

    expect(await revertBlockGoal(db, a, b.blockId, later(60))).toBe(true);
    expect(await theBlock()).toMatchObject({
      goal: "Story",
      successCriterion: null,
      checkIn: null,
    });
    expect(await asAccount(db, a, (tx) => aiGoalBlocks(tx, a, [b.blockId]))).toEqual(new Set());
    // Nothing left to undo.
    expect(await revertBlockGoal(db, a, b.blockId, later(61))).toBe(false);
  });

  it("undoes only the last goal, back to the one before it", async () => {
    const b = await theBlock();
    await applyBlockGoals(
      db,
      a,
      { reason: "r", goals: [goal(b.blockId, 2)], runId: null },
      later(70),
    );
    await applyBlockGoals(
      db,
      a,
      { reason: "r", goals: [goal(b.blockId, 3)], runId: null },
      later(71),
    );
    expect(await revertBlockGoal(db, a, b.blockId, later(72))).toBe(true);
    expect((await theBlock()).goal).toBe("Chapter 4, mission 2");
  });

  it("refuses blocks that ended or are no longer planned, and trims text to one line", async () => {
    const b = await theBlock();
    const ended = await applyBlockGoals(
      db,
      a,
      { reason: "r", goals: [goal(b.blockId)], runId: null },
      new Date("2026-12-09T20:00:00Z"),
    );
    expect(ended.refused).toEqual([{ blockId: b.blockId, why: "the block has ended" }]);

    const multi = await applyBlockGoals(
      db,
      a,
      {
        reason: "r",
        goals: [{ ...goal(b.blockId), goal: "  Two\nlines  " + "x".repeat(300) }],
        runId: null,
      },
      later(80),
    );
    expect(multi.applied).toBe(1);
    const g = (await theBlock()).goal!;
    expect(g.startsWith("Two lines")).toBe(true);
    expect(g).toHaveLength(200);

    await admin.block.update({ where: { id: b.blockId }, data: { status: "DONE" } });
    const done = await applyBlockGoals(
      db,
      a,
      { reason: "r", goals: [goal(b.blockId)], runId: null },
      later(90),
    );
    expect(done.refused).toEqual([{ blockId: b.blockId, why: "the block is done" }]);
    expect(done.proposalId).toBeNull();
  });
});
