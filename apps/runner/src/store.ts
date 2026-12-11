/**
 * The queue and the ledger are one table: an AiRun row is queued, then claimed, then finished.
 * Every query runs as the owner's account, so row-level security keeps the runner to the owner's runs.
 */
import {
  mergeAiStatus,
  priorityOf,
  readAiSettings,
  readAiStatus,
  routeFor,
  runDelta,
  spentShares,
  type AiSettings,
  type AiStatusPatch,
  type UsageSnapshot,
} from "@questline/ai";
import { asAccount, scoped, type AiOutcome, type Db, type Prisma } from "@questline/db";
import type { RateLimits } from "./provider";

export interface QueuedRun {
  id: string;
  job: string;
  input: unknown;
  approvedAt: Date | null;
  /** Approved with the cheaper option (4.3): runs on the job's lean route. */
  lighter: boolean;
  attempts: number;
}

/** The AiRun columns the worker writes. */
export interface RunPatch {
  outcome?: AiOutcome;
  provider?: string;
  model?: string;
  effort?: string;
  mode?: string;
  note?: string;
  notBefore?: Date | null;
  attempts?: number;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  numTurns?: number | null;
  toolCalls?: number | null;
  costUsdEstimate?: number | null;
  fiveHourPctBefore?: number | null;
  fiveHourPctAfter?: number | null;
  weekPctBefore?: number | null;
  weekPctAfter?: number | null;
  durationMs?: number | null;
  result?: Prisma.InputJsonValue | null;
  error?: string | null;
  sessionRef?: string | null;
  /** "key": a friend's API key paid (7.5). */
  paidBy?: string | null;
}

export interface Store {
  latestUsage(): Promise<UsageSnapshot | null>;
  recordUsage(limits: RateLimits, at: Date): Promise<void>;
  /** Queued runs due now, best first. */
  candidates(now: Date, limit: number): Promise<QueuedRun[]>;
  update(id: string, patch: RunPatch): Promise<void>;
  /** Moves a run from QUEUED to RUNNING. False if another worker got there first. */
  claim(id: string, patch: RunPatch): Promise<boolean>;
  /** Share of the week Questline's runs used since `since`, per budget share. */
  spentPct(since: Date): Promise<{ interactive: number; scheduled: number }>;
  /** Average share of the week one run of `job` costs, once there are enough measurements. */
  estimatePct(job: string): Promise<number | null>;
  /** Marks runs left RUNNING by a stopped runner as failed. */
  failInterrupted(before: Date): Promise<number>;
  /** The owner's AI settings from /settings (4.2). */
  aiSettings(): Promise<AiSettings>;
  /** Writes what the runner saw of the providers over the stored status (4.2). */
  recordStatus(patch: AiStatusPatch): Promise<void>;
}

/** Measurements needed before a job's estimate counts. */
export const MIN_MEASUREMENTS = 3;

/** The owner's account, from OWNER_STEAM_ID. The runner works for nobody else. */
export async function ownerAccountId(db: Db, steamId: string | undefined): Promise<string> {
  if (!steamId) throw new Error("OWNER_STEAM_ID is not set");
  const account = await scoped(db, { steamId }, (tx) =>
    tx.account.findUnique({ where: { steamId }, select: { id: true, isOwner: true } }),
  );
  if (!account?.isOwner) throw new Error("The owner has not signed in to Questline yet");
  return account.id;
}

export function prismaStore(db: Db, accountId: string): Store {
  const as = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) => asAccount(db, accountId, fn);
  const data = (p: RunPatch) =>
    ({
      ...p,
      result: p.result === null ? undefined : p.result,
    }) as Prisma.AiRunUpdateManyMutationInput;
  let statusWrites: Promise<void> = Promise.resolve();

  return {
    latestUsage: () =>
      as((tx) =>
        tx.usageReading.findFirst({
          where: { accountId },
          orderBy: { readAt: "desc" },
          select: {
            fiveHourPct: true,
            fiveHourResetsAt: true,
            weekPct: true,
            weekResetsAt: true,
            readAt: true,
          },
        }),
      ),

    recordUsage: async (l, at) => {
      await as((tx) =>
        tx.usageReading.create({
          data: {
            accountId,
            source: "runner",
            readAt: at,
            fiveHourPct: l.fiveHourPct,
            fiveHourResetsAt: l.fiveHourResetsAt,
            weekPct: l.weekPct,
            weekResetsAt: l.weekResetsAt,
          },
        }),
      );
    },

    candidates: (now, limit) =>
      as((tx) =>
        tx.aiRun.findMany({
          where: {
            accountId,
            outcome: "QUEUED",
            OR: [{ notBefore: null }, { notBefore: { lte: now } }],
          },
          orderBy: [{ priority: "asc" }, { queuedAt: "asc" }],
          take: limit,
          select: {
            id: true,
            job: true,
            input: true,
            approvedAt: true,
            lighter: true,
            attempts: true,
          },
        }),
      ),

    update: async (id, patch) => {
      await as((tx) => tx.aiRun.updateMany({ where: { id, accountId }, data: data(patch) }));
    },

    claim: async (id, patch) => {
      const { count } = await as((tx) =>
        tx.aiRun.updateMany({
          where: { id, accountId, outcome: "QUEUED" },
          data: data({ ...patch, outcome: "RUNNING" }),
        }),
      );
      return count === 1;
    },

    spentPct: async (since) =>
      spentShares(
        await as((tx) =>
          tx.aiRun.findMany({
            where: { accountId, startedAt: { gte: since }, weekPctAfter: { not: null } },
            select: { job: true, weekPctBefore: true, weekPctAfter: true },
          }),
        ),
      ),

    estimatePct: async (job) => {
      const runs = await as((tx) =>
        tx.aiRun.findMany({
          where: {
            accountId,
            job,
            outcome: "OK",
            weekPctBefore: { not: null },
            weekPctAfter: { not: null },
          },
          orderBy: { finishedAt: "desc" },
          take: 10,
          select: { weekPctBefore: true, weekPctAfter: true },
        }),
      );
      const ds = runs.map(runDelta).filter((d): d is number => d !== null);
      return ds.length < MIN_MEASUREMENTS ? null : ds.reduce((a, b) => a + b, 0) / ds.length;
    },

    failInterrupted: async (before) => {
      const { count } = await as((tx) =>
        tx.aiRun.updateMany({
          where: { accountId, outcome: "RUNNING", startedAt: { lt: before } },
          data: {
            outcome: "FAILED",
            error: "the runner stopped during this run",
            finishedAt: new Date(),
          },
        }),
      );
      return count;
    },

    aiSettings: async () =>
      readAiSettings(
        (
          await as((tx) =>
            tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { ai: true } }),
          )
        ).ai,
      ),

    // Read, merge, write: one at a time, since lane runs finish side by side (5.6.2).
    recordStatus: (patch) => {
      const write = statusWrites.then(() => mergeStatus(patch));
      statusWrites = write.catch(() => {});
      return write;
    },
  };

  async function mergeStatus(patch: AiStatusPatch) {
    await as(async (tx) => {
      const a = await tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { aiStatus: true },
      });
      const next = mergeAiStatus(readAiStatus(a.aiStatus), patch);
      await tx.account.update({
        where: { id: accountId },
        data: { aiStatus: next as unknown as Prisma.InputJsonValue },
      });
    });
  }
}

/** Queues a job at its route's priority, with the route it plans to take. Returns the run's id. */
export async function queueRun(
  db: Db,
  accountId: string,
  job: string,
  input: Prisma.InputJsonValue,
  trigger: "user" | "schedule",
): Promise<string> {
  const run = await asAccount(db, accountId, async (tx) => {
    // The planned route shows the owner's model and effort for the job (4.2), if any.
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true },
    });
    const route = routeFor(readAiSettings(a.ai), job);
    if (!route) throw new Error(`no route for job "${job}"`);
    const planned = route.normal;
    return tx.aiRun.create({
      data: {
        accountId,
        job,
        trigger,
        priority: priorityOf(route.class),
        input,
        provider:
          planned.provider === "claude" || planned.provider === "gemini"
            ? planned.provider
            : "none",
        model: planned.provider === "claude" ? planned.model : "none",
        effort: "effort" in planned ? planned.effort : "none",
        outcome: "QUEUED",
      },
      select: { id: true },
    });
  });
  return run.id;
}

/** True when a run of `job` for this date exists, however it ended: the nightly pass runs once a day. */
export async function hasRunFor(db: Db, accountId: string, job: string, day: string) {
  const n = await asAccount(db, accountId, (tx) =>
    tx.aiRun.count({ where: { accountId, job, input: { path: ["day"], equals: day } } }),
  );
  return n > 0;
}
