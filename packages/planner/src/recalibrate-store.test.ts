import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import { undoChange } from "./autonomy";
import { recalibrateEstimates, weeklyRecalibrate } from "./recalibrate-store";

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/planner test
describe.skipIf(!process.env.DATABASE_URL)("weekly estimate recalibration against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  let openMcTask: string;
  let lockedMcTask: string;
  let openGtaTask: string;
  const tag = `recal-${Date.now()}`;
  const now = new Date("2026-12-13T03:15:00Z"); // Sunday 04:15 Paris
  const daysAgo = (d: number, hourUtc = 18) => new Date(Date.UTC(2026, 11, 13 - d, hourUtc, 0, 0));

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (
      await admin.account.create({
        data: { steamId: `${tag}-a`, displayName: "Recal A", timezone: "Europe/Paris" },
      })
    ).id;
    b = (
      await admin.account.create({
        data: { steamId: `${tag}-b`, displayName: "Recal B", timezone: "Europe/Paris" },
      })
    ).id;

    // 3 completed Minecraft (L2 by default) quest tasks taking half their estimates (ratio 0.5)
    const dp = await admin.dayPlan.create({
      data: { accountId: a, day: new Date("2026-12-08T00:00:00Z") },
    });
    for (let i = 1; i <= 3; i++) {
      const t = await admin.task.create({
        data: {
          accountId: a,
          title: `ATMons quest ${i}`,
          gameKey: "atmons",
          estimateMin: 60,
          status: "DONE",
        },
      });
      await admin.block.create({
        data: {
          dayPlanId: dp.id,
          taskId: t.id,
          kind: "All the Mons",
          startsAt: daysAgo(i + 1),
          endsAt: new Date(daysAgo(i + 1).getTime() + 30 * 60_000),
          status: "DONE",
          doneMin: 30,
          checkedAt: daysAgo(i + 1),
        },
      });
    }

    // 3 completed GTA 6 (L1 by default) tasks taking 1.5x estimates (90 min for 60 min est)
    for (let i = 1; i <= 3; i++) {
      const t = await admin.task.create({
        data: {
          accountId: a,
          title: `GTA6 chapter ${i}`,
          gameKey: "gta6",
          estimateMin: 60,
          status: "DONE",
        },
      });
      await admin.block.create({
        data: {
          dayPlanId: dp.id,
          taskId: t.id,
          kind: "GTA 6",
          startsAt: daysAgo(i + 4),
          endsAt: new Date(daysAgo(i + 4).getTime() + 90 * 60_000),
          status: "DONE",
          doneMin: 90,
          checkedAt: daysAgo(i + 4),
        },
      });
    }

    // Open tasks to recalibrate
    openMcTask = (
      await admin.task.create({
        data: { accountId: a, title: "Next ATMons quest", gameKey: "atmons", estimateMin: 60 },
      })
    ).id;
    lockedMcTask = (
      await admin.task.create({
        data: {
          accountId: a,
          title: "Locked ATMons quest",
          gameKey: "atmons",
          estimateMin: 60,
          locked: true,
        },
      })
    ).id;
    openGtaTask = (
      await admin.task.create({
        data: { accountId: a, title: "Next GTA6 chapter", gameKey: "gta6", estimateMin: 60 },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.proposal.deleteMany({ where: { accountId: id } });
      await admin.revision.deleteMany({ where: { accountId: id } });
      await admin.dayPlan.deleteMany({ where: { accountId: id } });
      await admin.task.deleteMany({ where: { accountId: id } });
      await admin.playSession.deleteMany({ where: { accountId: id } });
      await admin.metricSnapshot.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("applies L2 estimates at once with Undo, waits at L1 or when locked, and keeps cooldown", async () => {
    const res = await weeklyRecalibrate(db, a, now);
    expect(res).not.toBeNull();
    // openMcTask applied at L2 (atmons defaults to L2); lockedMcTask and openGtaTask (L1) wait.
    expect(res!.applied).toBe(1);
    expect(res!.waiting).toBe(2);

    const [mc, locked, gta, snaps] = await asAccount(db, a, (tx) =>
      Promise.all([
        tx.task.findUniqueOrThrow({ where: { id: openMcTask }, select: { estimateMin: true } }),
        tx.task.findUniqueOrThrow({ where: { id: lockedMcTask }, select: { estimateMin: true } }),
        tx.task.findUniqueOrThrow({ where: { id: openGtaTask }, select: { estimateMin: true } }),
        tx.metricSnapshot.findMany({ where: { accountId: a }, select: { series: true } }),
      ]),
    );
    expect(mc.estimateMin).toBe(30);
    expect(locked.estimateMin).toBe(60);
    expect(gta.estimateMin).toBe(60);
    expect(snaps.some((s) => s.series === "pace:game:atmons")).toBe(true);

    // Undo restores the estimate cleanly.
    const undone = await asAccount(db, a, (tx) =>
      undoChange(tx, a, res!.appliedIds[0]!, 0, new Date(now.getTime() + 60_000)),
    );
    expect(undone).toBe("undone");
    const afterUndo = await asAccount(db, a, (tx) =>
      tx.task.findUniqueOrThrow({ where: { id: openMcTask }, select: { estimateMin: true } }),
    );
    expect(afterUndo.estimateMin).toBe(60);

    // Second weekly check the same day is skipped by cooldown.
    expect(await weeklyRecalibrate(db, a, new Date(now.getTime() + 3_600_000))).toBeNull();

    // A week later the same finished quests are still in the window: the tasks already recalibrated
    // (applied and undone, or waiting) are not scaled again, so estimates never compound.
    const nextWeek = await recalibrateEstimates(db, a, new Date(now.getTime() + 7 * 86_400_000));
    expect(nextWeek.proposed).toBe(0);

    // RLS: account B never sees A's data and gets 0 changes.
    const resB = await recalibrateEstimates(db, b, now);
    expect(resB.proposed).toBe(0);
  });
});
