import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import {
  acceptance,
  appliedLines,
  areaLabel,
  areaOf,
  defaultLevel,
  digestOf,
  digestText,
  editAutonomy,
  inForce,
  levelOf,
  readAutonomy,
  route,
  shouldPromote,
  submitChanges,
  undoChange,
  type Change,
} from "./autonomy";

const estimate: Change = { op: "set_estimate", taskId: "t", estimateMin: 30 };
const create: Change = { op: "create_task", task: { title: "x" } };
const DAY = 24 * 3_600_000;

describe("areas and levels", () => {
  it("puts a task in its game, else its project, else the planner", () => {
    expect(areaOf({ gameKey: "cs2", project: "Questline" })).toBe("game:cs2");
    expect(areaOf({ project: " Questline " })).toBe("project:Questline");
    expect(areaOf({ gameKey: " ", project: null })).toBe("planner");
    expect(areaLabel("game:mw4")).toBe("COD MW4");
    expect(areaLabel("game:cs2")).toBe("CS2");
    expect(areaLabel("project:Questline")).toBe("Questline");
  });

  it("starts the planner and the Minecraft packs at L2, the rest at L1", () => {
    expect(defaultLevel("planner")).toBe(2);
    expect(defaultLevel("game:atmons")).toBe(2);
    expect(defaultLevel("game:allofcreate")).toBe(2);
    expect(defaultLevel("game:mw4")).toBe(1);
    expect(defaultLevel("project:Questline")).toBe(1);
  });

  it("reads only what it understands", () => {
    const s = readAutonomy({
      areas: {
        "game:cs2": { level: 3, since: "2026-12-01T00:00:00Z" },
        bad: { level: 2 },
        planner: { level: 7, since: "x" },
      },
      budget: 500,
      dismissed: { planner: "nope" },
    });
    expect(s.areas).toEqual({ "game:cs2": { level: 3, since: "2026-12-01T00:00:00Z" } });
    expect(s.budget).toBe(20);
    expect(s.dismissed).toEqual({});
    expect(levelOf(s, "planner")).toEqual({ level: 2, since: null });
  });

  it("edits one thing at a time, and moving a level clears its dismissed suggestion", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    let s = readAutonomy({});
    s = editAutonomy(s, { dismiss: "planner" }, now);
    expect(s.dismissed.planner).toBe(now.toISOString());
    s = editAutonomy(s, { area: "planner", level: 3 }, now);
    expect(s.areas.planner).toEqual({ level: 3, since: now.toISOString() });
    expect(s.dismissed.planner).toBeUndefined();
    expect(editAutonomy(s, { budget: 5 }, now).budget).toBe(5);
    expect(() => editAutonomy(s, { budget: 0 }, now)).toThrow();
    expect(() => editAutonomy(s, { area: "planner", level: 4 }, now)).toThrow();
    expect(() => editAutonomy(s, { area: "nowhere", level: 1 }, now)).toThrow();
  });
});

describe("the gate", () => {
  const open = { locked: false, budgetLeft: 5 };
  it("follows the level", () => {
    expect(route(0, estimate, open)).toBe("refuse");
    expect(route(1, estimate, open)).toBe("wait");
    expect(route(2, estimate, open)).toBe("apply");
    expect(route(2, create, open)).toBe("wait");
    expect(route(3, create, open)).toBe("apply");
    expect(route(3, create, { locked: false, budgetLeft: 0 })).toBe("wait");
  });
  it("never applies a change to a locked item", () => {
    expect(route(2, estimate, { locked: true, budgetLeft: 5 })).toBe("wait");
    expect(route(3, create, { locked: true, budgetLeft: 5 })).toBe("wait");
    expect(route(0, estimate, { locked: true, budgetLeft: 5 })).toBe("refuse");
  });
  it("counts what is still in force", () => {
    expect(inForce({ changes: [1, 2, 3] })).toEqual([0, 1, 2]);
    expect(inForce({ changes: [1, 2, 3], undone: [1] })).toEqual([0, 2]);
    expect(inForce({ changes: [1, 2, 3], decision: { accepted: [2] } })).toEqual([2]);
    expect(inForce({ changes: [1, 2, 3], applied: [0, 1], undone: [0] })).toEqual([1]);
  });
});

describe("promotion and digest", () => {
  const now = new Date("2026-12-31T10:00:00Z");
  const old = new Date(now.getTime() - 20 * DAY).toISOString();
  it("suggests a move up after two weeks at 80% over at least 10 changes", () => {
    const s = readAutonomy({ areas: { "game:cs2": { level: 1, since: old } } });
    const stats = (accepted: number, rejected: number) => ({ accepted, rejected, first: null });
    expect(shouldPromote(s, "game:cs2", stats(8, 2), now)).toBe(true);
    expect(shouldPromote(s, "game:cs2", stats(7, 3), now)).toBe(false);
    expect(shouldPromote(s, "game:cs2", stats(5, 0), now)).toBe(false);
    const recent = readAutonomy({ areas: { "game:cs2": { level: 1, since: now.toISOString() } } });
    expect(shouldPromote(recent, "game:cs2", stats(10, 0), now)).toBe(false);
    const top = readAutonomy({ areas: { "game:cs2": { level: 3, since: old } } });
    expect(shouldPromote(top, "game:cs2", stats(10, 0), now)).toBe(false);
    const put = readAutonomy({
      areas: { "game:cs2": { level: 1, since: old } },
      dismissed: { "game:cs2": now.toISOString() },
    });
    expect(shouldPromote(put, "game:cs2", stats(10, 0), now)).toBe(false);
    // Never set: the level counts from the area's first AI change.
    expect(
      shouldPromote(
        readAutonomy({}),
        "planner",
        { accepted: 10, rejected: 0, first: new Date(old) },
        now,
      ),
    ).toBe(true);
  });
  it("says nothing on a quiet day", () => {
    expect(digestText({ total: 0, byArea: [], waiting: 2 })).toBeNull();
    expect(
      digestText({
        total: 3,
        byArea: [{ area: "planner", label: "Planner", count: 3 }],
        waiting: 1,
      }),
    ).toEqual({
      title: "The AI made 3 changes on its own",
      body: "Planner 3 · 1 waiting for you. Undo any of them on Quests.",
    });
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/planner test
describe.skipIf(!process.env.DATABASE_URL)("autonomy against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let task: string;
  const tag = `autonomy-${Date.now()}`;
  const now = new Date();

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    task = (await admin.task.create({ data: { accountId: a, title: "Story", estimateMin: 60 } }))
      .id;
  });

  afterAll(async () => {
    await admin.proposal.deleteMany({ where: { accountId: a } });
    await admin.revision.deleteMany({ where: { accountId: a } });
    await admin.dayPlan.deleteMany({ where: { accountId: a } });
    await admin.task.deleteMany({ where: { accountId: a } });
    await admin.account.delete({ where: { id: a } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  const submit = (changes: Change[]) =>
    asAccount(db, a, (tx) => submitChanges(tx, a, { reason: "pace", changes, runId: null }, now));

  it("applies at L2, lists it, and undoes it while nobody changed it since", async () => {
    const r = await submit([
      { op: "set_estimate", taskId: task, estimateMin: 90 },
      { op: "add_subtask", parentId: task, task: { title: "Chapter 1" } },
    ]);
    expect(r).toMatchObject({ applied: 2, waiting: 0, refused: [] });
    const lines = await appliedLines(db, a, now);
    expect(lines.map((l) => l.text)).toEqual([
      "Story: estimate 1 h → 90 min",
      "Subtask of Story: Chapter 1",
    ]);
    const [id] = r.appliedIds;

    // The subtask, once touched by the owner, stays.
    const sub = await admin.task.findFirstOrThrow({ where: { parentId: task } });
    await admin.revision.create({
      data: { accountId: a, entity: `task:${sub.id}`, actor: "USER", reason: "edited", after: {} },
    });
    expect(await asAccount(db, a, (tx) => undoChange(tx, a, id!, 1, now))).toBe("changed");
    expect(await asAccount(db, a, (tx) => undoChange(tx, a, id!, 0, now))).toBe("undone");
    expect((await admin.task.findUniqueOrThrow({ where: { id: task } })).estimateMin).toBe(60);
    expect(await asAccount(db, a, (tx) => undoChange(tx, a, id!, 0, now))).toBe("missing");

    // Kept one, undid one: 50% for the planner, and the digest counts the one in force.
    const stats = (await asAccount(db, a, (tx) => acceptance(tx, a, now))).get("planner");
    expect(stats).toMatchObject({ accepted: 1, rejected: 1 });
    const d = await asAccount(db, a, (tx) =>
      digestOf(tx, a, new Date(now.getTime() - DAY), new Date(now.getTime() + 1)),
    );
    expect(d).toMatchObject({ total: 1, byArea: [{ area: "planner", count: 1 }] });
  });

  it("keeps an estimate the owner changed since", async () => {
    const r = await submit([{ op: "set_estimate", taskId: task, estimateMin: 75 }]);
    await admin.task.update({ where: { id: task }, data: { estimateMin: 80 } });
    expect(await asAccount(db, a, (tx) => undoChange(tx, a, r.appliedIds[0]!, 0, now))).toBe(
      "changed",
    );
    expect((await admin.task.findUniqueOrThrow({ where: { id: task } })).estimateMin).toBe(80);
  });

  it("undoes a block goal read back from the database", async () => {
    const plan = await admin.dayPlan.create({
      data: { accountId: a, day: new Date("2030-02-01") },
    });
    const block = await admin.block.create({
      data: {
        dayPlanId: plan.id,
        taskId: task,
        kind: "task",
        startsAt: new Date("2030-02-01T18:00:00Z"),
        endsAt: new Date("2030-02-01T19:00:00Z"),
        goal: "Story",
      },
    });
    const after = { goal: "Mission 3", successCriterion: "Mission 3 passed", checkIn: "Passed?" };
    const r = await submit([
      {
        op: "set_block_goal",
        blockId: block.id,
        before: { goal: "Story", successCriterion: null, checkIn: null },
        after,
      },
    ]);
    expect(r.applied).toBe(1);
    expect(await asAccount(db, a, (tx) => undoChange(tx, a, r.appliedIds[0]!, 0, now))).toBe(
      "undone",
    );
    expect(await admin.block.findUniqueOrThrow({ where: { id: block.id } })).toMatchObject({
      goal: "Story",
      successCriterion: null,
    });
  });

  it("waits at L1 and writes nothing at L0", async () => {
    await admin.account.update({
      where: { id: a },
      data: { autonomy: { areas: { planner: { level: 1, since: now.toISOString() } } } },
    });
    const r1 = await submit([{ op: "set_estimate", taskId: task, estimateMin: 30 }]);
    expect(r1).toMatchObject({ applied: 0, waiting: 1 });
    const p = await admin.proposal.findUniqueOrThrow({ where: { id: r1.waitingIds[0]! } });
    expect(p).toMatchObject({ status: "PENDING", autonomy: 1, area: "planner" });
    await admin.account.update({
      where: { id: a },
      data: { autonomy: { areas: { planner: { level: 0, since: now.toISOString() } } } },
    });
    const r0 = await submit([{ op: "set_estimate", taskId: task, estimateMin: 30 }]);
    expect(r0).toMatchObject({ applied: 0, waiting: 0 });
    expect(r0.refused).toHaveLength(1);
    expect((await admin.task.findUniqueOrThrow({ where: { id: task } })).estimateMin).toBe(80);
  });
});
