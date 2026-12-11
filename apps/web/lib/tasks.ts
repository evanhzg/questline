import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";

/** Fields a person may set. Everything is scoped by account; a task id from another account behaves as missing. */
export const taskFields = z.object({
  title: z.string().trim().min(1).max(300),
  detail: z.string().max(5000).nullable(),
  status: z.enum(["TODO", "DOING", "DONE", "SKIPPED", "BLOCKED"]),
  gameKey: z.string().trim().max(50).nullable(),
  project: z.string().trim().max(100).nullable(),
  estimateMin: z.number().int().min(0).max(100000).nullable(),
  priority: z.number().int().min(-100).max(100),
  dueAt: z.iso.datetime().nullable(),
  /** Pins for the planner (3.4.1): the weekdays it may go on (0 Monday; empty: any), and the hours. */
  planWeekdays: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .refine((d) => new Set(d).size === d.length, "a weekday is given twice"),
  planFromMin: z.number().int().min(0).max(1410).multipleOf(30).nullable(),
  planToMin: z.number().int().min(30).max(1440).multipleOf(30).nullable(),
  /** Locked (7.1): the AI's changes to it always wait for review. */
  locked: z.boolean(),
});

const pinsInOrder = (t: { planFromMin?: number | null; planToMin?: number | null }) =>
  t.planFromMin == null || t.planToMin == null || t.planFromMin < t.planToMin;
const PIN_ORDER = { message: "the hours must end after they start", path: ["planToMin"] };

export const createTaskInput = taskFields
  .partial()
  .required({ title: true })
  .strict()
  .refine(pinsInOrder, PIN_ORDER);
export const updateTaskInput = taskFields.partial().strict().refine(pinsInOrder, PIN_ORDER);
export const commentInput = z.object({ body: z.string().trim().min(1).max(5000) }).strict();

export type UpdateTaskInput = z.infer<typeof updateTaskInput>;

const toData = (input: UpdateTaskInput) => {
  const { dueAt, ...rest } = input;
  return { ...rest, ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}) };
};

export const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

export const listTasks = (db: Db, accountId: string, status?: string) =>
  asAccount(db, accountId, (tx) =>
    tx.task.findMany({
      where: { accountId, ...(status ? { status: status as never } : {}) },
      orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "desc" }],
      // The AI's latest comment shows under the task in the list.
      include: {
        comments: {
          where: { author: "AI" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { body: true },
        },
      },
    }),
  );

export async function createTask(
  db: Db,
  accountId: string,
  input: z.infer<typeof createTaskInput>,
) {
  return asAccount(db, accountId, async (tx) => {
    const task = await tx.task.create({
      data: { accountId, createdBy: "USER", ...toData(input) } as never,
    });
    await tx.revision.create({
      data: {
        accountId,
        entity: `task:${task.id}`,
        before: undefined,
        after: json(task),
        actor: "USER",
        reason: "created",
      },
    });
    return task;
  });
}

export async function updateTask(db: Db, accountId: string, id: string, input: UpdateTaskInput) {
  return asAccount(db, accountId, async (tx) => {
    const before = await tx.task.findFirst({ where: { id, accountId } });
    if (!before) return null;
    const after = await tx.task.update({ where: { id }, data: toData(input) });
    const changed = Object.keys(input) as (keyof typeof before)[];
    await tx.revision.create({
      data: {
        accountId,
        entity: `task:${id}`,
        before: json(Object.fromEntries(changed.map((k) => [k, before[k]]))),
        after: json(Object.fromEntries(changed.map((k) => [k, after[k]]))),
        actor: "USER",
        reason: "edited",
      },
    });
    return after;
  });
}

export async function deleteTask(db: Db, accountId: string, id: string) {
  return asAccount(db, accountId, async (tx) => {
    const before = await tx.task.findFirst({ where: { id, accountId } });
    if (!before) return false;
    await tx.task.delete({ where: { id } });
    await tx.revision.create({
      data: {
        accountId,
        entity: `task:${id}`,
        before: json(before),
        after: undefined,
        actor: "USER",
        reason: "deleted",
      },
    });
    return true;
  });
}

export async function listComments(db: Db, accountId: string, taskId: string) {
  return asAccount(db, accountId, (tx) =>
    tx.comment.findMany({ where: { accountId, taskId }, orderBy: { createdAt: "asc" } }),
  );
}

export async function addComment(db: Db, accountId: string, taskId: string, body: string) {
  return asAccount(db, accountId, async (tx) => {
    const task = await tx.task.findFirst({
      where: { id: taskId, accountId },
      select: { id: true },
    });
    if (!task) return null;
    return tx.comment.create({ data: { accountId, taskId, author: "USER", body } });
  });
}

export const listHistory = (db: Db, accountId: string, taskId: string) =>
  asAccount(db, accountId, (tx) =>
    tx.revision.findMany({
      where: { accountId, entity: `task:${taskId}` },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  );
