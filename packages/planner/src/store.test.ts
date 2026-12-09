import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import { blocksBetween, packPlan, storedWindows } from "./store";

const h = (n: number) => n * 60;

describe("stored windows", () => {
  it("reads good windows and drops what is not windows", () => {
    expect(storedWindows([{ startMin: h(19), endMin: h(21), kind: "free" }])).toEqual([
      { startMin: h(19), endMin: h(21), kind: "free" },
    ]);
    expect(storedWindows("nope")).toEqual([]);
    expect(storedWindows([{ startMin: 1, endMin: 2, kind: "free" }])).toEqual([]);
    expect(storedWindows([{ startMin: 0, endMin: h(1), kind: "sleep" }])).toEqual([]);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/planner test
describe.skipIf(!process.env.DATABASE_URL)("the packer against Postgres", () => {
  let db: Db; // the app's connection, under row-level security
  let admin: Db; // the owner's, for fixtures
  let a: string;
  let b: string;
  let story: string;
  let bug: string;
  const tag = `pack-${Date.now()}`;
  // Wednesday 2026-12-09, 13:00 in Paris.
  const now = new Date("2026-12-09T12:00:00Z");
  const TODAY = "2026-12-09";

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (
      await admin.account.create({
        data: { steamId: `${tag}-a`, displayName: "A", timezone: "Europe/Paris" },
      })
    ).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    await admin.availabilityRule.createMany({
      data: [
        { accountId: a, weekday: 2, startMin: h(9), endMin: h(17), kind: "work" },
        { accountId: a, weekday: 2, startMin: h(19), endMin: h(23), kind: "free" },
      ],
    });
    story = (
      await admin.task.create({
        data: {
          accountId: a,
          title: "Story missions",
          gameKey: "gta6",
          estimateMin: 90,
          priority: 1,
        },
      })
    ).id;
    bug = (
      await admin.task.create({
        data: { accountId: a, title: "Fix the feed", project: "Questline", estimateMin: 60 },
      })
    ).id;
    // A task of B's never lands in A's plan.
    await admin.task.create({ data: { accountId: b, title: "B's task", estimateMin: 600 } });
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.dayPlan.deleteMany({ where: { accountId: id } });
      await admin.task.deleteMany({ where: { accountId: id } });
      await admin.availabilityRule.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  const blocks = (account: string) =>
    asAccount(db, account, (tx) => blocksBetween(tx, account, TODAY, "2026-12-16"));
  const iso = (s: string) => new Date(s).toISOString();

  it("plans work, tasks and a break into today", async () => {
    const s = await packPlan(db, a, now);
    expect(s).toMatchObject({
      from: TODAY,
      to: "2026-12-15",
      created: 3,
      removed: 0,
      plannedMin: 150,
      taskBlocks: { [TODAY]: 2 },
      unplaced: [],
    });
    const got = await blocks(a);
    expect(got.map((x) => [x.kind, x.startsAt, x.endsAt, x.task?.id ?? null])).toEqual([
      ["Work", iso("2026-12-09T08:00:00Z"), iso("2026-12-09T16:00:00Z"), null],
      ["GTA 6", iso("2026-12-09T18:00:00Z"), iso("2026-12-09T19:30:00Z"), story],
      // 20:30-21:00 Paris is the break after 90 minutes.
      ["Questline", iso("2026-12-09T20:00:00Z"), iso("2026-12-09T21:00:00Z"), bug],
    ]);
    expect(got[1]!.goal).toBe("Story missions");
  });

  it("keeps the same blocks, with their ids, when nothing changed", async () => {
    const before = (await blocks(a)).map((x) => x.id);
    const s = await packPlan(db, a, now);
    expect([s.created, s.removed]).toEqual([0, 0]);
    expect((await blocks(a)).map((x) => x.id)).toEqual(before);
  });

  it("leaves done blocks alone and re-plans what is left", async () => {
    const [, storyBlock, bugBlock] = await blocks(a);
    await admin.block.update({ where: { id: storyBlock!.id }, data: { status: "DONE" } });
    await admin.task.update({ where: { id: bug }, data: { estimateMin: 30 } });
    const s = await packPlan(db, a, now);
    expect([s.created, s.removed]).toEqual([1, 1]);
    const got = await blocks(a);
    expect(got.map((x) => [x.status, x.task?.id ?? null, x.startsAt])).toEqual([
      ["PLANNED", null, iso("2026-12-09T08:00:00Z")],
      ["DONE", story, iso("2026-12-09T18:00:00Z")],
      ["PLANNED", bug, iso("2026-12-09T19:30:00Z")],
    ]);
    expect(got.some((x) => x.id === bugBlock!.id)).toBe(false);
  });

  it("shows another account none of it, and plans nothing without a template", async () => {
    expect(await blocks(b)).toEqual([]);
    const s = await packPlan(db, b, now);
    expect(s.blocks).toBe(0);
    expect(s.unplaced.map((u) => u.title)).toEqual(["B's task"]);
    expect(await blocks(b)).toEqual([]);
  });
});
