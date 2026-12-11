import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { isEvolutionProposal } from "@questline/planner/evolution-store";
import {
  applyChange,
  areaLabel,
  describe,
  readOps,
  titlesFor,
  type Change,
} from "@questline/planner/autonomy";
import { isBuildsProposal } from "./builds";
import { json, taskFields } from "./tasks";

/** What `propose_tasks` stores. Read through a validator again: nothing from the AI is trusted as is. */
const proposed = taskFields
  .pick({
    title: true,
    detail: true,
    gameKey: true,
    project: true,
    estimateMin: true,
    priority: true,
    dueAt: true,
  })
  .partial()
  .required({ title: true })
  .strict();

/**
 * The stored changes, read again: a proposal's tasks must pass `proposed`, and only the kinds the gate
 * writes are read (7.1: new tasks and subtasks, estimates, edits, block goals). Null: it cannot be read.
 */
function storedOps(raw: unknown) {
  const ops = readOps(raw);
  if (!ops) return null;
  for (const c of ops.changes) {
    if ((c.op === "create_task" || c.op === "add_subtask") && !proposed.safeParse(c.task).success)
      return null;
  }
  return ops;
}

/** The fields a person can change before adding a task. The rest comes from the stored proposal. */
const picked = taskFields
  .pick({ title: true, detail: true, estimateMin: true, priority: true })
  .partial()
  .extend({ index: z.number().int().min(0) })
  .strict();

export const decisionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), tasks: z.array(picked).min(1).max(100) }).strict(),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(500).optional() }).strict(),
]);

export type Picked = z.infer<typeof picked>;
export type ProposedTask = z.infer<typeof proposed>;

export interface PendingProposal {
  id: string;
  createdAt: Date;
  reason: string;
  /** The area the changes belong to (7.1), and its name. */
  area: string;
  areaLabel: string;
  /**
   * New tasks and subtasks, which can be edited before they are added; `index` is the change's place in
   * the proposal. Empty, with `lines`, when the stored changes cannot be read: then it can only be rejected.
   */
  tasks: (ProposedTask & { index: number; duplicate: boolean; parent: string | null })[];
  /** Every other change, as one line each: estimates, edits, block goals. */
  lines: { index: number; text: string }[];
}

const sameTitle = (title: string) => title.trim().toLowerCase();

export const pendingProposals = (db: Db, accountId: string): Promise<PendingProposal[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = (
      await tx.proposal.findMany({
        where: { accountId, status: "PENDING" },
        orderBy: { createdAt: "asc" },
      })
    ).filter((r) => !isBuildsProposal(r.ops) && !isEvolutionProposal(r.ops)); // builds (5.8) and evolution (7.2) review apart
    if (rows.length === 0) return [];
    const open = await tx.task.findMany({
      where: { accountId, status: { in: ["TODO", "DOING", "BLOCKED"] } },
      select: { title: true },
    });
    const have = new Set(open.map((t) => sameTitle(t.title)));
    const read = rows.map((row) => ({ row, ops: storedOps(row.ops) }));
    const titles = await titlesFor(
      tx,
      accountId,
      read.flatMap((r) => r.ops?.changes ?? []),
    );
    return read.map(({ row, ops }) => {
      const area = row.area ?? "planner";
      const tasks: PendingProposal["tasks"] = [];
      const lines: PendingProposal["lines"] = [];
      ops?.changes.forEach((c, index) => {
        if (c.op === "create_task" || c.op === "add_subtask") {
          tasks.push({
            ...(c.task as ProposedTask),
            index,
            duplicate: have.has(sameTitle(c.task.title)),
            parent: c.op === "add_subtask" ? (titles.get(c.parentId) ?? "a task") : null,
          });
        } else lines.push({ index, text: describe(c, titles) });
      });
      return {
        id: row.id,
        createdAt: row.createdAt,
        reason: ops ? ops.reason : "This proposal cannot be read.",
        area,
        areaLabel: areaLabel(area),
        tasks,
        lines,
      };
    });
  });

/** Marks a proposal decided. Only one request can win, so a double tap adds nothing twice. */
async function claim(
  tx: Prisma.TransactionClient,
  accountId: string,
  id: string,
  status: "APPLIED" | "REJECTED",
  decision: Record<string, unknown>,
) {
  const row = await tx.proposal.findFirst({ where: { id, accountId, status: "PENDING" } });
  if (!row || isBuildsProposal(row.ops) || isEvolutionProposal(row.ops)) return null;
  const { count } = await tx.proposal.updateMany({
    where: { id, accountId, status: "PENDING" },
    data: {
      status,
      decidedAt: new Date(),
      // Kept beside the changes, so the record shows what was taken, changed and turned down.
      ops: json({ ...(row.ops as object), decision }),
    },
  });
  return count === 1 ? row : null;
}

/**
 * Applies the ticked changes, new tasks with the person's edits. Null when the proposal is not waiting
 * for this account; "invalid" when the ticks do not match its changes. Unticked ones are turned down.
 */
export async function acceptProposal(
  db: Db,
  accountId: string,
  id: string,
  picks: Picked[],
): Promise<string[] | "invalid" | null> {
  return asAccount(db, accountId, async (tx) => {
    const row = await tx.proposal.findFirst({ where: { id, accountId, status: "PENDING" } });
    if (!row || isBuildsProposal(row.ops) || isEvolutionProposal(row.ops)) return null;
    const ops = storedOps(row.ops);
    if (!ops) return "invalid";
    const { changes } = ops;
    const indexes = picks.map((p) => p.index);
    if (new Set(indexes).size !== indexes.length || indexes.some((i) => i >= changes.length)) {
      return "invalid";
    }
    const isTask = (c: Change) => c.op === "create_task" || c.op === "add_subtask";
    // Only new tasks take edits.
    if (picks.some(({ index, ...edits }) => !isTask(changes[index]!) && Object.keys(edits).length))
      return "invalid";
    const rows = picks.map(({ index, ...edits }) => {
      const change = changes[index]!;
      const original = (
        isTask(change) ? (change as { task: ProposedTask }).task : {}
      ) as ProposedTask;
      const changed = (Object.keys(edits) as (keyof typeof edits)[]).filter(
        (k) => edits[k] !== undefined && edits[k] !== (original[k] ?? defaults[k]),
      );
      return { index, change, original, edits, changed };
    });
    const claimed = await claim(tx, accountId, id, "APPLIED", {
      accepted: indexes,
      edited: rows
        .filter((r) => r.changed.length)
        .map((r) => ({ index: r.index, fields: r.changed })),
    });
    if (!claimed) return null;

    const ids: string[] = [];
    const applied: number[] = [];
    const now = Date.now();
    for (const { index, change, original, edits, changed } of rows) {
      if (!isTask(change)) {
        // Estimates, edits and block goals apply as the AI wrote them.
        if (await applyChange(tx, accountId, change, row.aiRunId, new Date(now)))
          applied.push(index);
        continue;
      }
      let parent: { id: string; gameKey: string | null; project: string | null } | null = null;
      if (change.op === "add_subtask") {
        parent = await tx.task.findFirst({
          where: { id: change.parentId, accountId },
          select: { id: true, gameKey: true, project: true },
        });
        if (!parent) continue; // its parent is gone
      }
      const { dueAt, ...fields } = original;
      const proposedData = {
        ...fields,
        dueAt: dueAt ? new Date(dueAt) : null,
        ...(parent
          ? {
              parentId: parent.id,
              gameKey: fields.gameKey ?? parent.gameKey,
              project: fields.project ?? parent.project,
            }
          : {}),
      };
      const task = await tx.task.create({
        data: { accountId, createdBy: "AI", ...proposedData, ...edits },
      });
      ids.push(task.id);
      applied.push(index);
      // The history reads as it happened: the AI's task, then the person's changes to it.
      await tx.revision.create({
        data: {
          accountId,
          entity: `task:${task.id}`,
          after: json({ ...task, ...proposedData }),
          actor: "AI",
          aiRunId: row.aiRunId,
          reason: "created",
          createdAt: new Date(now),
        },
      });
      if (changed.length) {
        const before = { ...defaults, ...original };
        await tx.revision.create({
          data: {
            accountId,
            entity: `task:${task.id}`,
            before: json(Object.fromEntries(changed.map((k) => [k, before[k]]))),
            after: json(Object.fromEntries(changed.map((k) => [k, task[k]]))),
            actor: "USER",
            reason: "edited",
            createdAt: new Date(now + 1),
          },
        });
      }
    }
    // What really applied: a change whose task is gone is left out.
    const after = await tx.proposal.findUniqueOrThrow({ where: { id }, select: { ops: true } });
    await tx.proposal.update({
      where: { id },
      data: { ops: json({ ...(after.ops as object), applied }) },
    });
    return ids;
  });
}

/** What a task holds when the proposal leaves a field out. */
const defaults = { title: "", detail: null, estimateMin: null, priority: 0 } as const;

export const rejectProposal = (db: Db, accountId: string, id: string, reason?: string) =>
  asAccount(db, accountId, async (tx) =>
    Boolean(await claim(tx, accountId, id, "REJECTED", reason ? { reason } : {})),
  );
