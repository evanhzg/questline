import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  addComment,
  createTask,
  createTaskInput,
  deleteTask,
  listComments,
  listHistory,
  listTasks,
  updateTask,
  updateTaskInput,
} from "./tasks";

describe("input validation", () => {
  it("needs a title and rejects unknown fields", () => {
    expect(createTaskInput.safeParse({}).success).toBe(false);
    expect(createTaskInput.safeParse({ title: "  " }).success).toBe(false);
    expect(createTaskInput.safeParse({ title: "ok", accountId: "x" }).success).toBe(false);
    expect(updateTaskInput.safeParse({ status: "NOPE" }).success).toBe(false);
    expect(updateTaskInput.safeParse({ status: "DONE", estimateMin: 30 }).success).toBe(true);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("tasks against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a: string;
  let b: string;
  const tag = `test-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  });

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.revision.deleteMany({ where: { accountId: id } });
      await admin.comment.deleteMany({ where: { accountId: id } });
      await admin.task.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
  });

  it("records a revision on create and on edit, with only the changed fields", async () => {
    const t = await createTask(db, a, { title: "Gold the Longshots" });
    expect(t.status).toBe("TODO");
    await updateTask(db, a, t.id, { status: "DONE", estimateMin: 45 });
    const history = await listHistory(db, a, t.id);
    expect(history.map((h) => h.reason)).toEqual(["edited", "created"]);
    expect(history[0]!.before).toEqual({ status: "TODO", estimateMin: null });
    expect(history[0]!.after).toEqual({ status: "DONE", estimateMin: 45 });
  });

  it("keeps accounts apart: another account cannot see, edit, comment on or delete a task", async () => {
    const t = await createTask(db, a, { title: "Private" });
    expect(await listTasks(db, b)).toEqual([]);
    expect(await updateTask(db, b, t.id, { title: "Hijacked" })).toBeNull();
    expect(await addComment(db, b, t.id, "hi")).toBeNull();
    expect(await deleteTask(db, b, t.id)).toBe(false);
    expect(await listComments(db, b, t.id)).toEqual([]);
    expect(await listHistory(db, b, t.id)).toEqual([]);
    expect((await listTasks(db, a)).find((x) => x.id === t.id)?.title).toBe("Private");
  });

  it("lists only the AI's latest comment with a task", async () => {
    const t = await createTask(db, a, { title: "Commented" });
    const say = (author: "AI" | "USER", body: string, second: number) =>
      admin.comment.create({
        data: {
          accountId: a,
          taskId: t.id,
          author,
          body,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)),
        },
      });
    await say("AI", "older", 1);
    await say("AI", "newer", 2);
    await say("USER", "mine", 3);
    const listed = (await listTasks(db, a)).find((x) => x.id === t.id);
    expect(listed?.comments).toEqual([{ body: "newer" }]);
  });

  it("stores comments, and deleting a task removes them but keeps the history", async () => {
    const t = await createTask(db, a, { title: "With comments" });
    await addComment(db, a, t.id, "first");
    expect((await listComments(db, a, t.id)).map((c) => c.body)).toEqual(["first"]);
    expect(await deleteTask(db, a, t.id)).toBe(true);
    expect(await listComments(db, a, t.id)).toEqual([]);
    expect((await listHistory(db, a, t.id))[0]!.reason).toBe("deleted");
  });
});
