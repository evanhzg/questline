import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ROUTES } from "@questline/ai";
import { KEY_JOBS } from "@questline/ai/own";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { hashToken } from "./usage";

/**
 * A friend's AI on their own plan, on their PC (7.5, part 2). Their desktop agent, signed in to their
 * own Claude Code, asks here for their queued jobs with its desktop-agent token, runs them, and posts
 * the result. Only an account whose AI is "My plan, on my PC" is served, never the owner: the owner's
 * jobs run on the owner's plans on the server, and a friend on rules or an API key is not served here.
 */

/** The jobs a friend's own AI runs, on their key or on their PC: their questions and plans only. */
export const PC_JOBS = KEY_JOBS;
/** The AI apps a PC can run: Claude Code, and Antigravity for Gemini plans (owner's choice). */
export const PC_PROVIDERS = ["claude", "gemini"] as const;
export type PcProvider = (typeof PC_PROVIDERS)[number];
/** A run's MCP token lives at most this long if the agent never reports back. */
const RUN_TOKEN_HOURS = 2;
/** The label marks a run's MCP token, so it is found and deleted when the run ends. */
const runLabel = (runId: string) => `PC run ${runId}`;
/** Seen in the last few minutes: the agent asks every 15 seconds while it runs. */
export const PC_ONLINE_MS = 3 * 60_000;

export class PcRunError extends Error {}

export interface PcRunClaim {
  id: string;
  job: string;
  input: unknown;
  provider: PcProvider;
  /** Null for Gemini: Antigravity picks its model. */
  model: string | null;
  effort: string;
  mcp: { url: string; token: string };
}

type Tx = Prisma.TransactionClient;

/**
 * Jobs wait for the PC with no time limit (owner's choice). What is cleaned up: the MCP tokens of runs
 * whose agent never came back.
 */
export async function expirePcRuns(tx: Tx, accountId: string, now = new Date()) {
  await tx.device.deleteMany({
    where: {
      accountId,
      kind: "AI_CLIENT",
      label: { startsWith: "PC run " },
      createdAt: { lt: new Date(now.getTime() - RUN_TOKEN_HOURS * 3_600_000) },
    },
  });
}

/**
 * The AI app and model for a job on this PC: the job's own Claude route when Claude Code can run now,
 * else Antigravity at the same effort. The agent leaves out an app whose plan is busy.
 */
export function pcRoute(job: string, providers: readonly PcProvider[]) {
  const r = ROUTES[job]?.normal;
  const effort = r && r.provider !== "rules" && r.provider !== "wait" ? r.effort : "medium";
  if (providers.includes("claude"))
    return {
      provider: "claude" as const,
      model: r?.provider === "claude" ? r.model : "claude-sonnet-5-5",
      effort,
    };
  if (providers.includes("gemini")) return { provider: "gemini" as const, model: null, effort };
  return null;
}

/**
 * Gives the agent the account's oldest due job, marked running, with a token for this run that reaches
 * only this account over MCP. Null when there is nothing to run.
 */
export async function claimPcRun(
  db: Db,
  accountId: string,
  mcpUrl: string,
  providers: readonly PcProvider[] = ["claude"],
  now = new Date(),
): Promise<PcRunClaim | null> {
  return asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { isOwner: true, aiMode: true },
    });
    if (a.isOwner) throw new PcRunError("The owner's jobs run on the server, not on a PC.");
    if (a.aiMode !== "OWN_PLAN_DESKTOP")
      throw new PcRunError('Your AI is not set to "My plan, on my PC" on /settings.');
    await expirePcRuns(tx, accountId, now);
    const run = await tx.aiRun.findFirst({
      where: {
        accountId,
        outcome: "QUEUED",
        job: { in: [...PC_JOBS] },
        OR: [{ notBefore: null }, { notBefore: { lte: now } }],
      },
      orderBy: [{ priority: "asc" }, { queuedAt: "asc" }],
      select: { id: true, job: true, input: true },
    });
    if (!run) return null;
    const route = pcRoute(run.job, providers);
    if (!route) return null;
    const { count } = await tx.aiRun.updateMany({
      where: { id: run.id, accountId, outcome: "QUEUED" },
      data: {
        outcome: "RUNNING",
        provider: route.provider,
        model: route.model ?? "agy",
        effort: route.effort,
        paidBy: "pc",
        startedAt: now,
        attempts: { increment: 1 },
      },
    });
    if (count !== 1) return null;
    const token = `qlt_${randomBytes(32).toString("base64url")}`;
    await tx.device.create({
      data: { accountId, kind: "AI_CLIENT", label: runLabel(run.id), tokenHash: hashToken(token) },
    });
    return { ...run, ...route, mcp: { url: mcpUrl, token } };
  });
}

export const pcResultInput = z
  .object({
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.string().max(2000).nullable().optional(),
    inputTokens: z.number().int().nonnegative().nullable().optional(),
    outputTokens: z.number().int().nonnegative().nullable().optional(),
    cacheReadTokens: z.number().int().nonnegative().nullable().optional(),
    cacheWriteTokens: z.number().int().nonnegative().nullable().optional(),
    numTurns: z.number().int().nonnegative().nullable().optional(),
    toolCalls: z.number().int().nonnegative().nullable().optional(),
    costUsd: z.number().nonnegative().nullable().optional(),
    durationMs: z.number().int().nonnegative().nullable().optional(),
    fiveHourPct: z.number().min(0).max(100).nullable().optional(),
    weekPct: z.number().min(0).max(100).nullable().optional(),
  })
  .strict();

/** Records what the agent ran, on this account's run only, and deletes the run's MCP token. */
export async function finishPcRun(
  db: Db,
  accountId: string,
  runId: string,
  r: z.infer<typeof pcResultInput>,
  now = new Date(),
): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const { count } = await tx.aiRun.updateMany({
      where: { id: runId, accountId, outcome: "RUNNING", paidBy: "pc" },
      data: {
        outcome: r.ok ? "OK" : "FAILED",
        result: r.ok && r.result !== undefined ? (r.result as Prisma.InputJsonValue) : undefined,
        error: r.ok ? null : (r.error ?? "The run failed on your PC."),
        inputTokens: r.inputTokens ?? null,
        outputTokens: r.outputTokens ?? null,
        cacheReadTokens: r.cacheReadTokens ?? null,
        cacheWriteTokens: r.cacheWriteTokens ?? null,
        numTurns: r.numTurns ?? null,
        toolCalls: r.toolCalls ?? null,
        costUsdEstimate: r.costUsd ?? null,
        durationMs: r.durationMs ?? null,
        fiveHourPctAfter: r.fiveHourPct ?? null,
        weekPctAfter: r.weekPct ?? null,
        finishedAt: now,
      },
    });
    await tx.device.deleteMany({
      where: { accountId, kind: "AI_CLIENT", label: runLabel(runId) },
    });
    return count === 1;
  });
}
