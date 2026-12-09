import {
  BUILT_JOBS,
  JOB_INFO,
  ROUTES,
  WEEK_MS,
  changeAiSettings,
  lighterRoute,
  modelKey,
  pace,
  readAiSettings,
  readAiStatus,
  routeFor,
  routeLabel,
  runnerQuiet,
  spentShares,
  type AiSettings,
  type AiSettingsChange,
  type AiStatus,
  type Effort,
  type Mode,
  type ModelKey,
} from "@questline/ai";
import { asAccount, type Db, type Prisma } from "@questline/db";

export interface AiJobView {
  job: string;
  label: string;
  about: string;
  /** Where the job's normal route goes in the plan's table. */
  provider: "claude" | "gemini";
  tableModel: ModelKey | null;
  tableEffort: Effort;
  /** Always waits for the owner's OK. */
  alwaysAsk: boolean;
}

/** Where this week stands against the owner's limits (4.3). */
export interface AiUsageView {
  mode: Mode;
  reason: string;
  weekPct: number | null;
  passedPct: number | null;
  /** ISO time, or null with no reading. */
  weekResetsAt: string | null;
  stale: boolean;
  /** Share of the week Questline's runs used since the last reset, per budget share. */
  spent: { interactive: number; scheduled: number };
}

/** A run waiting for the owner's OK (4.3). */
export interface ApprovalView {
  id: string;
  job: string;
  label: string;
  /** ISO time it was queued. */
  queuedAt: string;
  /** The route it would take, in words. */
  route: string;
  /** The cheaper option, in words, or null when there is none. */
  lighter: string | null;
  /** Why it asks, from the governor. */
  note: string | null;
}

export interface AiView {
  settings: AiSettings;
  status: AiStatus;
  /** The runner has not written its status lately. */
  quiet: boolean;
  jobs: AiJobView[];
  usage: AiUsageView;
  approvals: ApprovalView[];
}

/** The jobs the settings page shows: those the runner can run, in the table's order. */
export const aiJobs = (): AiJobView[] =>
  Object.values(ROUTES)
    .filter((r) => (BUILT_JOBS as readonly string[]).includes(r.job))
    .flatMap((r) => {
      const n = r.normal;
      if (n.provider !== "claude" && n.provider !== "gemini") return [];
      return [
        {
          job: r.job,
          label: JOB_INFO[r.job]?.label ?? r.job,
          about: JOB_INFO[r.job]?.about ?? "",
          provider: n.provider,
          tableModel: n.provider === "claude" ? modelKey(n.model) : null,
          tableEffort: n.effort,
          alwaysAsk: r.alwaysAsk ?? false,
        },
      ];
    });

const isMode = (m: string | null): m is Mode => m === "normal" || m === "lean" || m === "paused";

/** A waiting run as the page shows it: the route the governor chose it for, and the cheaper one. */
export function approvalView(
  settings: AiSettings,
  run: { id: string; job: string; queuedAt: Date; mode: string | null; note: string | null },
): ApprovalView {
  const route = routeFor(settings, run.job);
  const mode = isMode(run.mode) ? run.mode : "normal";
  const lighter = route && lighterRoute(route);
  return {
    id: run.id,
    job: run.job,
    label: JOB_INFO[run.job]?.label ?? run.job,
    queuedAt: run.queuedAt.toISOString(),
    route: route ? routeLabel(route[mode]) : "unknown",
    lighter: lighter && mode === "normal" ? routeLabel(lighter.normal) : null,
    note: run.note,
  };
}

export async function loadAi(db: Db, accountId: string, now = new Date()): Promise<AiView> {
  const [a, reading, waiting] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { ai: true, aiStatus: true },
      }),
      tx.usageReading.findFirst({ where: { accountId }, orderBy: { readAt: "desc" } }),
      tx.aiRun.findMany({
        where: { accountId, outcome: "AWAITING_APPROVAL" },
        orderBy: { queuedAt: "asc" },
        take: 50,
        select: { id: true, job: true, queuedAt: true, mode: true, note: true },
      }),
    ]),
  );
  const settings = readAiSettings(a.ai);
  const status = readAiStatus(a.aiStatus);
  const p = pace(reading, now, settings.usage);
  const spent = p.weekResetsAt
    ? spentShares(
        await asAccount(db, accountId, (tx) =>
          tx.aiRun.findMany({
            where: {
              accountId,
              startedAt: { gte: new Date(p.weekResetsAt!.getTime() - WEEK_MS) },
              weekPctAfter: { not: null },
            },
            select: { job: true, weekPctBefore: true, weekPctAfter: true },
          }),
        ),
      )
    : { interactive: 0, scheduled: 0 };
  return {
    settings,
    status,
    quiet: runnerQuiet(status, now),
    jobs: aiJobs(),
    usage: {
      mode: p.mode,
      reason: p.reason,
      weekPct: p.weekPct,
      passedPct: p.passedPct,
      weekResetsAt: p.weekResetsAt?.toISOString() ?? null,
      stale: p.stale,
      spent,
    },
    approvals: waiting.map((r) => approvalView(settings, r)),
  };
}

export const APPROVAL_ACTIONS = ["approve", "lighter", "later", "cancel"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

/** A choice that cannot be made now, with a reason to show. */
export class ApprovalError extends Error {}

/**
 * The owner's answer to a run waiting for approval (4.3): run it, run it on the cheaper route, run it
 * after the weekly reset, or cancel it. False when no such run waits.
 */
export async function decideApproval(
  db: Db,
  accountId: string,
  id: string,
  action: ApprovalAction,
  now = new Date(),
): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const run = await tx.aiRun.findFirst({
      where: { id, accountId, outcome: "AWAITING_APPROVAL" },
      select: { job: true, mode: true },
    });
    if (!run) return false;
    const where = { id, accountId, outcome: "AWAITING_APPROVAL" as const };
    if (action === "cancel") {
      const { count } = await tx.aiRun.updateMany({
        where,
        data: { outcome: "CANCELLED", finishedAt: now, note: "cancelled on /settings" },
      });
      return count === 1;
    }
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true },
    });
    const settings = readAiSettings(a.ai);
    let notBefore: Date | null = null;
    let lighter = false;
    if (action === "lighter") {
      const route = routeFor(settings, run.job);
      if (!route || !lighterRoute(route))
        throw new ApprovalError("This job has no cheaper option.");
      lighter = true;
    } else if (action === "later") {
      const reading = await tx.usageReading.findFirst({
        where: { accountId },
        orderBy: { readAt: "desc" },
      });
      const resetsAt = pace(reading, now, settings.usage).weekResetsAt;
      if (!resetsAt)
        throw new ApprovalError("No usage reading yet, so the weekly reset is not known.");
      notBefore = resetsAt;
    }
    const { count } = await tx.aiRun.updateMany({
      where,
      data: {
        outcome: "QUEUED",
        approvedAt: now,
        lighter,
        notBefore,
        note:
          action === "later"
            ? `approved for after the weekly reset (${notBefore!.toISOString()})`
            : action === "lighter"
              ? "approved with the cheaper option"
              : "approved",
      },
    });
    return count === 1;
  });
}

/** Applies a change from the page. Throws AiSettingsError with a reason to show. */
export async function saveAi(db: Db, accountId: string, change: AiSettingsChange): Promise<AiView> {
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true },
    });
    const next = changeAiSettings(readAiSettings(a.ai), change);
    await tx.account.update({
      where: { id: accountId },
      data: { ai: next as unknown as Prisma.InputJsonValue },
    });
  });
  return loadAi(db, accountId);
}
