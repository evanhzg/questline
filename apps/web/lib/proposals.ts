import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { isEvolutionProposal } from "@questline/planner/evolution-store";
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

const storedOps = z.object({
  reason: z.string(),
  changes: z.array(z.object({ op: z.literal("create_task"), task: proposed })),
});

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
  /** Empty when the stored changes cannot be read; such a proposal can only be rejected. */
  tasks: (ProposedTask & { duplicate: boolean })[];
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
    return rows.map((row) => {
      const ops = storedOps.safeParse(row.ops);
      return {
        id: row.id,
        createdAt: row.createdAt,
        reason: ops.success ? ops.data.reason : "This proposal cannot be read.",
        tasks: ops.success
          ? ops.data.changes.map(({ task }) => ({
              ...task,
              duplicate: have.has(sameTitle(task.title)),
            }))
          : [],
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
 * Adds the ticked tasks, with the person's edits. Null when the proposal is not waiting for this account;
 * "invalid" when the ticks do not match its tasks. Unticked tasks are turned down with the proposal.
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
    const ops = storedOps.safeParse(row.ops);
    if (!ops.success) return "invalid";
    const { changes } = ops.data;
    const indexes = picks.map((p) => p.index);
    if (new Set(indexes).size !== indexes.length || indexes.some((i) => i >= changes.length)) {
      return "invalid";
    }
    const rows = picks.map(({ index, ...edits }) => {
      const original = changes[index]!.task;
      const changed = (Object.keys(edits) as (keyof typeof edits)[]).filter(
        (k) => edits[k] !== undefined && edits[k] !== (original[k] ?? defaults[k]),
      );
      return { index, original, edits, changed };
    });
    const claimed = await claim(tx, accountId, id, "APPLIED", {
      accepted: indexes,
      edited: rows
        .filter((r) => r.changed.length)
        .map((r) => ({ index: r.index, fields: r.changed })),
    });
    if (!claimed) return null;

    const ids: string[] = [];
    const now = Date.now();
    for (const { original, edits, changed } of rows) {
      const { dueAt, ...fields } = original;
      const proposedData = { ...fields, dueAt: dueAt ? new Date(dueAt) : null };
      const task = await tx.task.create({
        data: { accountId, createdBy: "AI", ...proposedData, ...edits },
      });
      ids.push(task.id);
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
    return ids;
  });
}

/** What a task holds when the proposal leaves a field out. */
const defaults = { title: "", detail: null, estimateMin: null, priority: 0 } as const;

export const rejectProposal = (db: Db, accountId: string, id: string, reason?: string) =>
  asAccount(db, accountId, async (tx) =>
    Boolean(await claim(tx, accountId, id, "REJECTED", reason ? { reason } : {})),
  );
