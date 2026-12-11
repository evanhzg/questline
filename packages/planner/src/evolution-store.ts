// Database store and validator for Evolution signals (7.2).
// Scans MetricSnapshot, PlaySession, Block check-ins/skips and open Tasks as the account (RLS),
// stores PENDING Proposal rows citing their evidence, and applies or rejects them safely.
import { asAccount, type Db, type Prisma } from "@questline/db";
import {
  COOLDOWN_DAYS,
  detectEvolutionSignals,
  EVOLUTION_KIND,
  type BlockRecord,
  type EvolutionAction,
  type EvolutionSignal,
  type SignalEvidence,
  type SignalKind,
} from "./evolution";
import { readPrefs } from "./prefs";
import { measureStepPace, type PaceBlock } from "./recalibrate";
import { checkSettings, readSettings, type PlanSettings } from "./settings";
import { accountZone, packPlan, type PackSummary } from "./store";

const DAY_MS = 86_400_000;
/** Max pending evolution proposals kept per account at once. */
export const MAX_PENDING_EVOLUTION = 6;
const SIGNALS = new Set<SignalKind>(["plateau", "acceleration", "fatigue", "drift"]);

export interface EvolutionOps {
  kind: typeof EVOLUTION_KIND;
  signal: SignalKind;
  title: string;
  reason: string;
  evidence: SignalEvidence;
  action: EvolutionAction;
  decision?: {
    choice: string;
    reason?: string;
    replan?: boolean;
  };
}

export interface PendingEvolutionProposal {
  id: string;
  createdAt: Date;
  signal: SignalKind;
  title: string;
  reason: string;
  evidence: SignalEvidence;
  action: EvolutionAction;
}

export interface ScanEvolutionResult {
  detected: number;
  created: number;
  skippedCooldown: number;
  proposalIds: string[];
}

export type EvolutionDecisionInput =
  | {
      action: "accept";
      title?: string;
      estimateMin?: number;
      priority?: number;
    }
  | {
      action: "add_goal";
      title?: string;
      estimateMin?: number;
      priority?: number;
    }
  | {
      action: "keep_goals";
      replan?: boolean;
    }
  | {
      action: "reject";
      reason?: string;
    };

export interface EvolutionDecisionResult {
  id: string;
  status: "APPLIED" | "REJECTED";
  choice: string;
  createdTaskId?: string;
  updatedTaskIds?: string[];
  replanned?: PackSummary;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** True when a Proposal.ops value is an evolution signal proposal (7.2). */
export function isEvolutionProposal(ops: unknown): boolean {
  return (ops as { kind?: unknown } | null)?.kind === EVOLUTION_KIND;
}

/** Parses and validates stored EvolutionOps; null when malformed. */
export function asEvolutionOps(raw: unknown): EvolutionOps | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.kind !== EVOLUTION_KIND) return null;
  if (typeof o.signal !== "string" || !SIGNALS.has(o.signal as SignalKind)) return null;
  if (typeof o.title !== "string" || typeof o.reason !== "string") return null;
  const ev = o.evidence as Partial<SignalEvidence> | null;
  if (
    !ev ||
    typeof ev.summary !== "string" ||
    typeof ev.subjectKey !== "string" ||
    typeof ev.windowDays !== "number" ||
    !Array.isArray(ev.metrics)
  ) {
    return null;
  }
  const act = o.action as { op?: unknown } | null;
  if (!act || typeof act.op !== "string") return null;
  if (!["create_task", "pull_goals", "tune_planner", "drift_question"].includes(act.op)) {
    return null;
  }
  return raw as EvolutionOps;
}

/** Pending evolution signal proposals for this account, oldest first. */
export const pendingEvolution = (db: Db, accountId: string): Promise<PendingEvolutionProposal[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.proposal.findMany({
      where: { accountId, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 30,
    });
    return rows.flatMap((r) => {
      const ops = asEvolutionOps(r.ops);
      if (!ops) return [];
      return [
        {
          id: r.id,
          createdAt: r.createdAt,
          signal: ops.signal,
          title: ops.title,
          reason: ops.reason,
          evidence: ops.evidence,
          action: ops.action,
        },
      ];
    });
  });

/**
 * Runs the evolution signal rules for `accountId` and creates PENDING proposals (with cited
 * evidence) for any new signal not currently pending or within its cooldown window.
 */
export async function scanEvolutionSignals(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<ScanEvolutionResult> {
  const { tz } = await accountZone(db, accountId);
  const since21d = new Date(now.getTime() - 21 * DAY_MS);
  const since14d = new Date(now.getTime() - 14 * DAY_MS);

  const detected = await asAccount(db, accountId, async (tx) => {
    const [account, metrics, sessions, blocks, openTasks, recentProposals] = await Promise.all([
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { planner: true, prefs: true },
      }),
      tx.metricSnapshot.findMany({
        where: { accountId, at: { gte: since14d, lte: now } },
        orderBy: { at: "asc" },
        take: 2000,
        select: { series: true, value: true, at: true },
      }),
      tx.playSession.findMany({
        where: { accountId, startedAt: { gte: since21d, lte: now } },
        orderBy: { startedAt: "asc" },
        take: 1000,
        select: {
          id: true,
          gameKey: true,
          project: true,
          startedAt: true,
          endedAt: true,
          detectedBy: true,
          debrief: true,
        },
      }),
      tx.block.findMany({
        where: { dayPlan: { accountId }, startsAt: { gte: since21d, lte: now } },
        include: {
          task: {
            select: {
              id: true,
              title: true,
              gameKey: true,
              project: true,
              estimateMin: true,
              priority: true,
              dueAt: true,
              status: true,
            },
          },
        },
        orderBy: { startsAt: "asc" },
        take: 1500,
      }),
      tx.task.findMany({
        where: { accountId, status: { in: ["TODO", "DOING", "BLOCKED"] } },
        select: {
          id: true,
          title: true,
          gameKey: true,
          project: true,
          status: true,
          estimateMin: true,
          priority: true,
          dueAt: true,
        },
        take: 500,
      }),
      tx.proposal.findMany({
        where: {
          accountId,
          ops: { path: ["kind"], equals: EVOLUTION_KIND },
          OR: [{ status: "PENDING" }, { createdAt: { gte: since14d } }],
        },
        select: { status: true, ops: true, createdAt: true, decidedAt: true },
      }),
    ]);

    const settings = readSettings(account.planner);
    const prefs = readPrefs(account.prefs);
    const { byArea } = measureStepPace({
      now,
      blocks: blocks as unknown as PaceBlock[],
      sessions,
    });
    const signals = detectEvolutionSignals({
      now,
      timezone: tz,
      settings,
      metrics,
      sessions,
      blocks: blocks as BlockRecord[],
      openTasks,
      paceByArea: byArea,
      hiddenGames: prefs.hiddenGames,
    });

    let pendingCount = 0;
    const blockedSubjects = new Set<string>();
    for (const p of recentProposals) {
      const ops = asEvolutionOps(p.ops);
      if (!ops) continue;
      if (p.status === "PENDING") {
        pendingCount += 1;
        blockedSubjects.add(ops.evidence.subjectKey);
        continue;
      }
      const refAt = p.decidedAt ?? p.createdAt;
      const cooldownMs = COOLDOWN_DAYS[ops.signal] * DAY_MS;
      if (now.getTime() - refAt.getTime() < cooldownMs) {
        blockedSubjects.add(ops.evidence.subjectKey);
      }
    }

    const toCreate: EvolutionSignal[] = [];
    let skippedCooldown = 0;
    for (const s of signals) {
      if (blockedSubjects.has(s.subjectKey)) {
        skippedCooldown += 1;
        continue;
      }
      if (pendingCount + toCreate.length >= MAX_PENDING_EVOLUTION) break;
      blockedSubjects.add(s.subjectKey);
      toCreate.push(s);
    }

    const proposalIds: string[] = [];
    for (const s of toCreate) {
      const ops: EvolutionOps = {
        kind: EVOLUTION_KIND,
        signal: s.signal,
        title: s.title,
        reason: s.reason,
        evidence: s.evidence,
        action: s.action,
      };
      const row = await tx.proposal.create({
        data: {
          accountId,
          aiRunId: null,
          autonomy: 1,
          status: "PENDING",
          ops: json(ops),
        },
        select: { id: true },
      });
      proposalIds.push(row.id);
    }

    return {
      detected: signals.length,
      created: proposalIds.length,
      skippedCooldown,
      proposalIds,
    };
  });

  return detected;
}

function cleanTaskOverrides(
  base: { title: string; estimateMin: number; priority: number },
  input: { title?: string; estimateMin?: number; priority?: number },
): { title: string; estimateMin: number; priority: number } | null {
  const title = (input.title ?? base.title).replace(/\s+/g, " ").trim().slice(0, 300);
  const estimateMin = input.estimateMin ?? base.estimateMin;
  const priority = input.priority ?? base.priority;
  if (
    !title ||
    !Number.isInteger(estimateMin) ||
    estimateMin < 5 ||
    estimateMin > 1440 ||
    !Number.isInteger(priority) ||
    priority < -100 ||
    priority > 100
  ) {
    return null;
  }
  return { title, estimateMin, priority };
}

/**
 * Validates and applies (or rejects) a pending evolution signal proposal.
 * Returns null if not found/already decided, "invalid" if the action/edits fail validation.
 */
export async function decideEvolution(
  db: Db,
  accountId: string,
  id: string,
  input: EvolutionDecisionInput,
  now = new Date(),
): Promise<EvolutionDecisionResult | "invalid" | null> {
  const outcome = await asAccount(
    db,
    accountId,
    async (
      tx,
    ): Promise<
      | { status: "null" }
      | { status: "invalid" }
      | {
          status: "ok";
          result: Omit<EvolutionDecisionResult, "replanned">;
          shouldReplan: boolean;
        }
    > => {
      const row = await tx.proposal.findFirst({
        where: { id, accountId, status: "PENDING" },
        select: { id: true, ops: true },
      });
      const ops = row ? asEvolutionOps(row.ops) : null;
      if (!row || !ops) return { status: "null" };

      if (input.action === "reject") {
        const reason = input.reason?.replace(/\s+/g, " ").trim().slice(0, 500) || undefined;
        const nextOps: EvolutionOps = {
          ...ops,
          decision: { choice: "reject", ...(reason ? { reason } : {}) },
        };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "REJECTED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };
        return {
          status: "ok",
          result: { id, status: "REJECTED", choice: "reject" },
          shouldReplan: false,
        };
      }

      if (input.action === "keep_goals") {
        if (ops.action.op !== "drift_question") return { status: "invalid" };
        const replan = input.replan ?? true;
        const nextOps: EvolutionOps = {
          ...ops,
          decision: { choice: "keep_goals", replan },
        };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "APPLIED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };
        return {
          status: "ok",
          result: { id, status: "APPLIED", choice: "keep_goals" },
          shouldReplan: replan,
        };
      }

      if (input.action === "add_goal") {
        if (ops.action.op !== "drift_question") return { status: "invalid" };
        const taskSpec = cleanTaskOverrides(ops.action.suggestedTask, input);
        if (!taskSpec) return { status: "invalid" };

        const nextOps: EvolutionOps = {
          ...ops,
          decision: { choice: "add_goal", replan: true },
        };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "APPLIED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };

        const task = await tx.task.create({
          data: {
            accountId,
            createdBy: "RULE",
            title: taskSpec.title,
            detail: ops.action.suggestedTask.detail,
            gameKey: ops.action.suggestedTask.gameKey,
            project: ops.action.suggestedTask.project,
            estimateMin: taskSpec.estimateMin,
            priority: taskSpec.priority,
          },
        });
        await tx.revision.create({
          data: {
            accountId,
            entity: `task:${task.id}`,
            after: json(task),
            actor: "RULE",
            reason: `evolution:${ops.signal}`,
            createdAt: now,
          },
        });
        return {
          status: "ok",
          result: { id, status: "APPLIED", choice: "add_goal", createdTaskId: task.id },
          shouldReplan: true,
        };
      }

      // input.action === "accept"
      if (ops.action.op === "create_task") {
        const taskSpec = cleanTaskOverrides(ops.action.task, input);
        if (!taskSpec) return { status: "invalid" };

        const nextOps: EvolutionOps = { ...ops, decision: { choice: "accept" } };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "APPLIED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };

        const task = await tx.task.create({
          data: {
            accountId,
            createdBy: "RULE",
            title: taskSpec.title,
            detail: ops.action.task.detail,
            gameKey: ops.action.task.gameKey,
            project: ops.action.task.project,
            estimateMin: taskSpec.estimateMin,
            priority: taskSpec.priority,
          },
        });
        await tx.revision.create({
          data: {
            accountId,
            entity: `task:${task.id}`,
            after: json(task),
            actor: "RULE",
            reason: `evolution:${ops.signal}`,
            createdAt: now,
          },
        });
        return {
          status: "ok",
          result: { id, status: "APPLIED", choice: "accept", createdTaskId: task.id },
          shouldReplan: true,
        };
      }

      if (ops.action.op === "pull_goals") {
        const proposed = ops.action.tasks;
        const existing = await tx.task.findMany({
          where: {
            accountId,
            id: { in: proposed.map((t) => t.taskId) },
            status: { in: ["TODO", "DOING", "BLOCKED"] },
          },
          select: { id: true, dueAt: true, priority: true },
        });
        const byId = new Map(existing.map((t) => [t.id, t]));
        const updates: {
          id: string;
          before: { dueAt: Date | null; priority: number };
          after: { dueAt: Date | null; priority: number };
        }[] = [];

        for (const p of proposed) {
          const cur = byId.get(p.taskId);
          if (!cur) continue;
          const nextDue = p.proposedDueAt ? new Date(p.proposedDueAt) : cur.dueAt;
          if (nextDue && Number.isNaN(nextDue.getTime())) return { status: "invalid" };
          const nextPri = Math.max(-100, Math.min(100, Math.trunc(p.proposedPriority)));
          updates.push({
            id: cur.id,
            before: { dueAt: cur.dueAt, priority: cur.priority },
            after: { dueAt: nextDue, priority: nextPri },
          });
        }

        const nextOps: EvolutionOps = { ...ops, decision: { choice: "accept", replan: true } };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "APPLIED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };

        for (const u of updates) {
          await tx.task.update({
            where: { id: u.id },
            data: { dueAt: u.after.dueAt, priority: u.after.priority },
          });
          await tx.revision.create({
            data: {
              accountId,
              entity: `task:${u.id}`,
              before: json(u.before),
              after: json(u.after),
              actor: "RULE",
              reason: `evolution:${ops.signal}`,
              createdAt: now,
            },
          });
        }
        return {
          status: "ok",
          result: {
            id,
            status: "APPLIED",
            choice: "accept",
            updatedTaskIds: updates.map((u) => u.id),
          },
          shouldReplan: true,
        };
      }

      if (ops.action.op === "tune_planner") {
        const account = await tx.account.findUniqueOrThrow({
          where: { id: accountId },
          select: { planner: true },
        });
        const before = readSettings(account.planner);
        let nextSettings: PlanSettings;
        try {
          nextSettings = checkSettings({ ...before, ...ops.action.after });
        } catch {
          return { status: "invalid" };
        }

        const nextOps: EvolutionOps = { ...ops, decision: { choice: "accept", replan: true } };
        const { count } = await tx.proposal.updateMany({
          where: { id, accountId, status: "PENDING" },
          data: { status: "APPLIED", decidedAt: now, ops: json(nextOps) },
        });
        if (count !== 1) return { status: "null" };

        await tx.account.update({
          where: { id: accountId },
          data: { planner: nextSettings as unknown as Prisma.InputJsonValue },
        });
        await tx.revision.create({
          data: {
            accountId,
            entity: `account:${accountId}`,
            before: json(before),
            after: json(nextSettings),
            actor: "RULE",
            reason: `evolution:${ops.signal}`,
            createdAt: now,
          },
        });
        return {
          status: "ok",
          result: { id, status: "APPLIED", choice: "accept" },
          shouldReplan: true,
        };
      }

      return { status: "invalid" };
    },
  );

  if (outcome.status === "null") return null;
  if (outcome.status === "invalid") return "invalid";
  const replanned = outcome.shouldReplan ? await packPlan(db, accountId, now) : undefined;
  return { ...outcome.result, ...(replanned ? { replanned } : {}) };
}
