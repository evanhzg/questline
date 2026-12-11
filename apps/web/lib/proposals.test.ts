import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { acceptProposal, decisionInput, pendingProposals, rejectProposal } from "./proposals";
import { createTask, listHistory, listTasks } from "./tasks";

describe("decision input", () => {
  it("accepts ticks with edits, and nothing the person may not change", () => {
    const accept = (task: object) => decisionInput.safeParse({ action: "accept", tasks: [task] });
    expect(accept({ index: 0, title: "ok", estimateMin: null }).success).toBe(true);
    expect(accept({ index: 0, title: " " }).success).toBe(false);
    expect(accept({ index: 0, status: "DONE" }).success).toBe(false);
    expect(accept({ index: 0, accountId: "x" }).success).toBe(false);
    expect(decisionInput.safeParse({ action: "accept", tasks: [] }).success).toBe(false);
    expect(decisionInput.safeParse({ action: "reject" }).success).toBe(true);
  });
});

// These need a migrated Postgres, like the task tests.
describe.skipIf(!process.env.DATABASE_URL)("proposals against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  const tag = `test-prop-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  });

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.proposal.deleteMany({ where: { accountId: id } });
      await admin.revision.deleteMany({ where: { accountId: id } });
      await admin.task.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
  });

  const propose = async (...tasks: Record<string, string | number>[]) =>
    (
      await admin.proposal.create({
        data: {
          accountId: a,
          ops: { reason: "A plan", changes: tasks.map((task) => ({ op: "create_task", task })) },
        },
      })
    ).id;
  const stored = (id: string) => admin.proposal.findUniqueOrThrow({ where: { id } });

  it("adds only the ticked tasks, with the edits, and keeps the record", async () => {
    const id = await propose(
      { title: "Keep", gameKey: "mw4", estimateMin: 30, dueAt: "2026-12-24T00:00:00.000Z" },
      { title: "Drop" },
      { title: "Change", estimateMin: 60 },
    );
    const added = await acceptProposal(db, a, id, [
      { index: 0, title: "Keep", detail: null, estimateMin: 30, priority: 0 },
      { index: 2, title: "Changed", estimateMin: 45 },
    ]);
    expect(added).toHaveLength(2);
    const tasks = await listTasks(db, a);
    expect(tasks.map((t) => t.title).sort()).toEqual(["Changed", "Keep"]);
    const keep = tasks.find((t) => t.title === "Keep")!;
    expect(keep).toMatchObject({ createdBy: "AI", gameKey: "mw4", estimateMin: 30 });
    expect(keep.dueAt?.toISOString()).toBe("2026-12-24T00:00:00.000Z");
    expect((await listHistory(db, a, keep.id)).map((h) => h.actor)).toEqual(["AI"]);

    const changed = tasks.find((t) => t.title === "Changed")!;
    const history = await listHistory(db, a, changed.id);
    expect(history.map((h) => [h.actor, h.reason])).toEqual([
      ["USER", "edited"],
      ["AI", "created"],
    ]);
    expect(history[0]!.before).toEqual({ title: "Change", estimateMin: 60 });
    expect(history[0]!.after).toEqual({ title: "Changed", estimateMin: 45 });

    const row = await stored(id);
    expect(row.status).toBe("APPLIED");
    expect(row.decidedAt).not.toBeNull();
    expect((row.ops as { decision: unknown }).decision).toEqual({
      accepted: [0, 2],
      edited: [{ index: 2, fields: ["title", "estimateMin"] }],
    });
  });

  it("decides a proposal once, even when two requests arrive together", async () => {
    const id = await propose({ title: "Once" });
    const results = await Promise.all([
      acceptProposal(db, a, id, [{ index: 0 }]),
      acceptProposal(db, a, id, [{ index: 0 }]),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await listTasks(db, a)).filter((t) => t.title === "Once")).toHaveLength(1);
    expect(await rejectProposal(db, a, id)).toBe(false);
  });

  it("rejects with a reason, adding nothing", async () => {
    const id = await propose({ title: "No thanks" });
    expect(await rejectProposal(db, a, id, "Not this week")).toBe(true);
    expect((await listTasks(db, a)).some((t) => t.title === "No thanks")).toBe(false);
    const row = await stored(id);
    expect(row.status).toBe("REJECTED");
    expect((row.ops as { decision: unknown }).decision).toEqual({ reason: "Not this week" });
    expect((await pendingProposals(db, a)).some((p) => p.id === id)).toBe(false);
  });

  it("flags what you already have, and refuses ticks that do not match", async () => {
    await createTask(db, a, { title: "Already there" });
    const id = await propose({ title: "already there " }, { title: "New" });
    const pending = (await pendingProposals(db, a)).find((p) => p.id === id);
    expect(pending!.tasks.map((t) => t.duplicate)).toEqual([true, false]);
    expect(await acceptProposal(db, a, id, [{ index: 2 }])).toBe("invalid");
    expect(await acceptProposal(db, a, id, [{ index: 1 }, { index: 1 }])).toBe("invalid");
    expect((await stored(id)).status).toBe("PENDING");
  });

  it("keeps accounts apart", async () => {
    const id = await propose({ title: "Private suggestion" });
    expect(await pendingProposals(db, b)).toEqual([]);
    expect(await acceptProposal(db, b, id, [{ index: 0 }])).toBeNull();
    expect(await rejectProposal(db, b, id)).toBe(false);
    expect((await stored(id)).status).toBe("PENDING");
  });

  it("lets an unreadable proposal be rejected but not accepted", async () => {
    const id = (await admin.proposal.create({ data: { accountId: a, ops: { odd: true } } })).id;
    const found = (await pendingProposals(db, a)).find((p) => p.id === id);
    expect(found?.tasks).toEqual([]);
    expect(await acceptProposal(db, a, id, [{ index: 0 }])).toBe("invalid");
    expect(await rejectProposal(db, a, id)).toBe(true);
  });

  it("excludes evolution proposals from task proposals", async () => {
    const id = (
      await admin.proposal.create({
        data: {
          accountId: a,
          ops: {
            kind: "evolution",
            signal: "fatigue",
            title: "Fatigue",
            reason: "Short sessions",
            evidence: { summary: "s", metrics: [], windowDays: 7, subjectKey: "fatigue:planner" },
            action: { op: "tune_planner", before: {}, after: { mode: "spread" } },
          },
        },
      })
    ).id;
    expect((await pendingProposals(db, a)).some((p) => p.id === id)).toBe(false);
    expect(await acceptProposal(db, a, id, [{ index: 0 }])).toBeNull();
    expect(await rejectProposal(db, a, id)).toBe(false);
  });
});
