import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import {
  applyBlockGoals,
  GOAL_MAX,
  GoalBudgetError,
  LINE_MAX,
  MAX_GOAL_SETS_PER_DAY,
  MAX_GOALS_PER_CALL,
  scheduleFor,
} from "@questline/planner/goals";
import { accountZone } from "@questline/planner/store";
import { dayIn, isDay } from "@questline/planner/time";
import type { Caller } from "./auth.js";

/** The most proposals that can wait for review at once, and the most changes in one proposal. */
export const MAX_PENDING_PROPOSALS = 5;
export const MAX_TASKS_PER_PROPOSAL = 20;
/** AI comments go straight onto tasks, so they are capped per account (Phase 0 review). */
export const MAX_AI_COMMENTS_PER_HOUR = 10;

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});
const fail = (message: string) => ({
  isError: true,
  content: [{ type: "text" as const, text: message }],
});

const status = z.enum(["TODO", "DOING", "DONE", "SKIPPED", "BLOCKED"]);

export const proposedTask = z
  .object({
    title: z.string().trim().min(1).max(300),
    detail: z.string().max(5000).optional(),
    gameKey: z.string().trim().max(50).optional(),
    project: z.string().trim().max(100).optional(),
    estimateMin: z.number().int().min(0).max(100000).optional(),
    priority: z.number().int().min(-100).max(100).optional(),
    dueAt: z.iso.datetime().optional(),
  })
  .strict();

/**
 * Tools for one caller. Reads are scoped to the caller's account. The AI changes nothing directly:
 * `propose_tasks` creates a proposal that waits for review, `comment` adds a visible comment tagged as the AI's,
 * and `set_block_goals` goes through the planner's validator, which applies goals at once (owner's choice, L2)
 * as an applied proposal each block of which can be undone.
 */
export function registerTools(server: McpServer, db: Db, caller: Caller) {
  const { accountId, runId } = caller;
  const scopedTo = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    asAccount(db, accountId, fn);
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    "get_profile",
    {
      title: "Get profile",
      description:
        "The signed-in player: display name, how their AI is set up, and how many tasks they have in each status.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () => {
      const { account, counts } = await scopedTo(async (tx) => ({
        account: await tx.account.findUniqueOrThrow({
          where: { id: accountId },
          select: { displayName: true, aiMode: true, createdAt: true },
        }),
        counts: await tx.task.groupBy({ by: ["status"], where: { accountId }, _count: true }),
      }));
      return text({
        ...account,
        tasksByStatus: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      });
    },
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description: "The player's tasks, open work first. Filter by status, game or project.",
      inputSchema: {
        status: status.optional(),
        gameKey: z.string().max(50).optional(),
        project: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: readOnly,
    },
    async ({ status: s, gameKey, project, limit }) => {
      const tasks = await scopedTo((tx) =>
        tx.task.findMany({
          where: {
            accountId,
            ...(s && { status: s }),
            ...(gameKey && { gameKey }),
            ...(project && { project }),
          },
          orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
          take: limit,
          select: {
            id: true,
            title: true,
            status: true,
            gameKey: true,
            project: true,
            estimateMin: true,
            priority: true,
            dueAt: true,
            detail: true,
            createdBy: true,
          },
        }),
      );
      return text(
        tasks.map((t) => ({
          ...t,
          detail: t.detail && t.detail.length > 500 ? `${t.detail.slice(0, 500)}...` : t.detail,
        })),
      );
    },
  );

  server.registerTool(
    "get_history",
    {
      title: "Get task history",
      description:
        "Every change to one task, newest first: who changed what, from which value to which.",
      inputSchema: {
        taskId: z.string().min(1).max(64),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: readOnly,
    },
    async ({ taskId, limit }) =>
      text(
        await scopedTo((tx) =>
          tx.revision.findMany({
            where: { accountId, entity: `task:${taskId}` },
            orderBy: { createdAt: "desc" },
            take: limit,
            select: { actor: true, reason: true, before: true, after: true, createdAt: true },
          }),
        ),
      ),
  );

  server.registerTool(
    "get_progress",
    {
      title: "Get game progress",
      description:
        "The player's progress on objectives from the game knowledge packs, optionally for one game.",
      inputSchema: {
        gameKey: z.string().max(50).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      },
      annotations: readOnly,
    },
    async ({ gameKey, limit }) => {
      const rows = await scopedTo((tx) =>
        tx.progress.findMany({
          where: { accountId, ...(gameKey && { node: { pack: { gameKey } } }) },
          take: limit,
          orderBy: { updatedAt: "desc" },
          select: {
            state: true,
            counter: true,
            counts: true,
            target: true,
            source: true,
            updatedAt: true,
            node: {
              select: {
                packRef: true,
                title: true,
                pack: { select: { gameKey: true, version: true } },
              },
            },
          },
        }),
      );
      return text(
        rows.map((r) => ({
          objective: r.node.packRef,
          title: r.node.title,
          game: r.node.pack.gameKey,
          packVersion: r.node.pack.version,
          state: r.state,
          counter: r.counter,
          counts: r.counts,
          target: r.target,
          source: r.source,
          updatedAt: r.updatedAt,
        })),
      );
    },
  );

  server.registerTool(
    "propose_tasks",
    {
      title: "Propose tasks",
      description:
        `Suggest new tasks for the player to review. Nothing is added until they accept. Give a short reason the player will read. ` +
        `At most ${MAX_TASKS_PER_PROPOSAL} tasks per call, and at most ${MAX_PENDING_PROPOSALS} proposals can wait at once. Tasks that duplicate an open task are skipped.`,
      inputSchema: {
        reason: z.string().trim().min(1).max(500),
        tasks: z.array(proposedTask).min(1).max(MAX_TASKS_PER_PROPOSAL),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ reason, tasks }) =>
      scopedTo(async (tx) => {
        // Task proposals only: builds/structures (5.8, 5.12) and evolution signals (7.2) wait apart.
        const pending = (
          await tx.proposal.findMany({
            where: { accountId, status: "PENDING" },
            select: { ops: true },
          })
        ).filter((p) => {
          const kind = (p.ops as { kind?: unknown } | null)?.kind;
          return kind !== "builds" && kind !== "structure" && kind !== "evolution";
        }).length;
        if (pending >= MAX_PENDING_PROPOSALS) {
          return fail(
            `${pending} proposals are already waiting for review. Do not propose more until the player has reviewed them.`,
          );
        }
        const open = await tx.task.findMany({
          where: { accountId, status: { in: ["TODO", "DOING", "BLOCKED"] } },
          select: { title: true },
        });
        const have = new Set(open.map((t) => t.title.trim().toLowerCase()));
        const fresh = tasks.filter((t) => !have.has(t.title.trim().toLowerCase()));
        const skipped = tasks.length - fresh.length;
        if (fresh.length === 0)
          return text({
            created: false,
            skipped,
            message: "Every task already exists as an open task.",
          });

        const proposal = await tx.proposal.create({
          data: {
            accountId,
            aiRunId: runId,
            autonomy: 0,
            ops: { reason, changes: fresh.map((task) => ({ op: "create_task", task })) },
          },
          select: { id: true },
        });
        return text({
          created: true,
          proposalId: proposal.id,
          tasks: fresh.length,
          skipped,
          status: "PENDING",
        });
      }),
  );

  server.registerTool(
    "comment",
    {
      title: "Comment on a task",
      description: "Add a comment to one task. It shows to the player as written by the AI.",
      inputSchema: { taskId: z.string().min(1).max(64), body: z.string().trim().min(1).max(5000) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ taskId, body }) =>
      scopedTo(async (tx) => {
        const task = await tx.task.findFirst({
          where: { id: taskId, accountId },
          select: { id: true },
        });
        if (!task) return fail("No task with that id.");
        const recent = await tx.comment.count({
          where: { accountId, author: "AI", createdAt: { gte: new Date(Date.now() - 3_600_000) } },
        });
        if (recent >= MAX_AI_COMMENTS_PER_HOUR) {
          return fail(
            `The AI already wrote ${recent} comments in the last hour. Do not comment again; put anything else in your result.`,
          );
        }
        const c = await tx.comment.create({
          data: { accountId, taskId, author: "AI", aiRunId: runId, body },
          select: { id: true },
        });
        return text({ commentId: c.id });
      }),
  );
  server.registerTool(
    "get_schedule",
    {
      title: "Get schedule",
      description:
        "One day of the player's plan: the blocks the planner packed (each with its task, if any, and its current goal) " +
        "and the calendar events of that day. Times are the player's clock. Day defaults to today.",
      inputSchema: {
        day: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("YYYY-MM-DD"),
      },
      annotations: readOnly,
    },
    async ({ day }) => {
      const d = day ?? dayIn(new Date(), (await accountZone(db, accountId)).tz);
      if (!isDay(d)) return fail("Not a date.");
      return text(await scheduleFor(db, accountId, d));
    },
  );

  server.registerTool(
    "set_block_goals",
    {
      title: "Set block goals",
      description:
        `Give planned blocks a concrete goal, a success criterion and a check-in question. They apply at once and the player can undo each one. ` +
        `Only blocks with a task that are still planned and have not ended take a goal; the answer lists any refused, and why. ` +
        `At most ${MAX_GOALS_PER_CALL} blocks per call and ${MAX_GOAL_SETS_PER_DAY} calls per day: send every block of the day in one call.`,
      inputSchema: {
        reason: z.string().trim().min(1).max(500),
        goals: z
          .array(
            z
              .object({
                blockId: z.string().min(1).max(64),
                goal: z.string().trim().min(1).max(GOAL_MAX),
                successCriterion: z.string().trim().min(1).max(LINE_MAX),
                checkIn: z.string().trim().min(1).max(LINE_MAX),
              })
              .strict(),
          )
          .min(1)
          .max(MAX_GOALS_PER_CALL),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ reason, goals }) => {
      try {
        return text(await applyBlockGoals(db, accountId, { reason, goals, runId }));
      } catch (e) {
        if (e instanceof GoalBudgetError) return fail(e.message);
        throw e;
      }
    },
  );
}
