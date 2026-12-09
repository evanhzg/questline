import { NextResponse } from "next/server";
import { asAccount } from "@questline/db";
import { readNotify } from "@questline/planner/notify";
import { accountZone } from "@questline/planner/store";
import { dayAtUtc, dayIn } from "@questline/planner/time";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { TEST_PROJECT, testQuests } from "@/lib/notify-test";

export const dynamic = "force-dynamic";

/**
 * The Test button: three random quests with goals, planned back to back from just after the heads-up
 * would fire, so the notifications can be tried within a few minutes. They are system-made test data
 * (project "notification-test"), nothing the AI proposed, and DELETE clears them.
 */
export const POST = () =>
  withAccount(async (accountId) => {
    const database = db();
    const { tz } = await accountZone(database, accountId);
    const now = new Date();
    const day = dayIn(now, tz);
    const quests = await asAccount(database, accountId, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { notify: true },
      });
      const lead = readNotify(account.notify).leadMin;
      // Games the account already tracks come first; the shared games are the fallback.
      const mine = await tx.task.findMany({
        where: { accountId, gameKey: { not: null }, project: { not: TEST_PROJECT } },
        distinct: ["gameKey"],
        select: { gameKey: true },
        take: 6,
      });
      const games = mine.length
        ? mine.map((t) => t.gameKey!)
        : (await tx.game.findMany({ select: { key: true } })).map((g) => g.key);
      const picked = testQuests(games, 3);
      const plan = await tx.dayPlan.upsert({
        where: { accountId_day: { accountId, day: dayAtUtc(day) } },
        create: { accountId, day: dayAtUtc(day) },
        update: {},
      });
      // The first block starts a minute after its heads-up is due (or in two minutes with none).
      const first = new Date(Math.ceil((now.getTime() + (lead + 1) * 60_000) / 60_000) * 60_000);
      let at = first;
      for (const q of picked) {
        const task = await tx.task.create({
          data: {
            accountId,
            gameKey: q.gameKey,
            project: TEST_PROJECT,
            title: q.title,
            detail: q.detail,
            estimateMin: q.estimateMin,
            createdBy: "SYSTEM",
          },
        });
        const end = new Date(at.getTime() + 30 * 60_000);
        await tx.block.create({
          data: {
            dayPlanId: plan.id,
            taskId: task.id,
            startsAt: at,
            endsAt: end,
            kind: q.gameKey ?? "Test",
            goal: q.goal,
            successCriterion: q.successCriterion,
            checkIn: q.checkIn,
          },
        });
        at = end;
      }
      return { picked, first };
    });
    publish(accountId, "plan.changed", { day });
    return NextResponse.json({
      firstAt: quests.first.toISOString(),
      quests: quests.picked.map((q) => ({ title: q.title, goal: q.goal })),
    });
  });

/** Removes the test quests and their blocks and notices. */
export const DELETE = () =>
  withAccount(async (accountId) => {
    await asAccount(db(), accountId, async (tx) => {
      const tasks = await tx.task.findMany({
        where: { accountId, project: TEST_PROJECT },
        select: { id: true },
      });
      const ids = tasks.map((t) => t.id);
      const blocks = await tx.block.findMany({
        where: { taskId: { in: ids } },
        select: { id: true },
      });
      await tx.notice.deleteMany({
        where: { accountId, blockId: { in: blocks.map((b) => b.id) } },
      });
      await tx.block.deleteMany({ where: { taskId: { in: ids } } });
      await tx.task.deleteMany({ where: { accountId, id: { in: ids } } });
    });
    publish(accountId, "plan.changed", { day: "" });
    return NextResponse.json({ ok: true });
  });
