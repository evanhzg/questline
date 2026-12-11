// Ledger dashboard (7.4): acceptance per job and per area, estimate accuracy, usage per accepted
// change, and the proposals you overrode with your reasons. Every read runs as the account (RLS).
import { JOB_INFO } from "@questline/ai";
import { asAccount, type Db } from "@questline/db";
import {
  areaLabel,
  areaOf,
  inForce,
  levelOf,
  readAutonomy,
  type AutonomySettings,
  type Level,
} from "@questline/planner/autonomy";
import { isEvolutionProposal } from "@questline/planner/evolution-store";
import { isBuildsProposal } from "./builds";

const DAY_MS = 86_400_000;

export const LEDGER_WINDOWS = [7, 30, 90] as const;
export type LedgerWindow = (typeof LEDGER_WINDOWS)[number];
export const DEFAULT_LEDGER_WINDOW: LedgerWindow = 30;

export function parseLedgerWindow(raw: string | null | undefined): LedgerWindow {
  const n = Number(raw);
  return LEDGER_WINDOWS.includes(n as LedgerWindow) ? (n as LedgerWindow) : DEFAULT_LEDGER_WINDOW;
}

export interface LedgerRunRow {
  id: string;
  job: string;
  provider: string;
  model: string;
  effort: string;
  outcome: string;
  weekPctBefore: number | null;
  weekPctAfter: number | null;
  costUsdEstimate: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
  queuedAt: Date;
}

export interface LedgerProposalRow {
  id: string;
  area: string | null;
  status: string;
  autonomy: number;
  ops: unknown;
  createdAt: Date;
  decidedAt: Date | null;
  aiRun: { id: string; job: string } | null;
}

export interface LedgerBlockRow {
  startsAt: Date;
  endsAt: Date;
  status: string;
  doneMin: number | null;
  task: {
    id: string;
    title: string;
    gameKey: string | null;
    project: string | null;
    estimateMin: number | null;
    status: string;
  } | null;
}

export interface LedgerPaceSnapshot {
  series: string;
  value: number;
  at: Date;
}

export interface JobLedger {
  job: string;
  label: string;
  runs: number;
  okRuns: number;
  failedRuns: number;
  accepted: number;
  rejected: number;
  rate: number | null;
  weekPct: number;
  costUsd: number;
  tokens: number;
  weekPctPerAccepted: number | null;
  costUsdPerAccepted: number | null;
  tokensPerAccepted: number | null;
}

export interface AreaLedger {
  area: string;
  label: string;
  level: Level;
  accepted: number;
  rejected: number;
  rate: number | null;
}

export interface AreaAccuracy {
  area: string;
  label: string;
  tasks: number;
  within25: number;
  accuracyPct: number;
  estimatedMin: number;
  actualMin: number;
  paceRatio: number;
}

export interface PaceEntry {
  key: string;
  label: string;
  ratio: number;
  at: string;
}

export type OverrideKind = "rejected" | "undone" | "edited" | "partial";

export interface OverrideEntry {
  id: string;
  at: string;
  kind: OverrideKind;
  job: string;
  jobLabel: string;
  area: string;
  areaLabel: string;
  proposalReason: string;
  userReason: string | null;
  summary: string;
}

export interface LedgerSummary {
  days: LedgerWindow;
  totals: {
    runs: number;
    accepted: number;
    rejected: number;
    rate: number | null;
    weekPct: number;
    costUsd: number;
    tokens: number;
    weekPctPerAccepted: number | null;
    costUsdPerAccepted: number | null;
    tokensPerAccepted: number | null;
    accuracyPct: number | null;
    accuracyTasks: number;
    overrides: number;
  };
  byJob: JobLedger[];
  byArea: AreaLedger[];
  accuracy: AreaAccuracy[];
  paces: PaceEntry[];
  overrides: OverrideEntry[];
}

const CUSTOM_JOB_LABELS: Record<string, string> = {
  evolution: "Evolution signals",
  recalibration: "Estimate recalibration",
  rules: "Rules",
};

export function jobLabel(job: string): string {
  return JOB_INFO[job]?.label ?? CUSTOM_JOB_LABELS[job] ?? job.replaceAll("_", " ");
}

function cleanText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s || null;
}

function proposalJob(p: LedgerProposalRow): string {
  if (p.aiRun?.job) return p.aiRun.job;
  const o = p.ops as { kind?: unknown } | null;
  if (o?.kind === "evolution") return "evolution";
  if (o?.kind === "block_goals") return "nightly_plan";
  if (o?.kind === "atmons-tailor") return "tailor";
  if (isBuildsProposal(o)) return o?.kind === "structure" ? "structure" : "builds";
  return "rules";
}

function proposalArea(p: LedgerProposalRow): string {
  if (p.area) return p.area;
  const o = p.ops as { area?: unknown; packId?: unknown } | null;
  if (typeof o?.area === "string" && o.area) return o.area;
  if (typeof o?.packId === "string" && o.packId) return "game:atmons";
  return "planner";
}

function summarizeChangesList(changes: unknown[]): string {
  const ops = changes
    .map((c) => (c as { op?: unknown } | null)?.op)
    .filter((op): op is string => typeof op === "string");
  if (!ops.length) return `${changes.length} change(s)`;
  const unique = [...new Set(ops)];
  return `${changes.length} ${unique.join(", ")}`;
}

interface ProposalStats {
  accepted: number;
  rejected: number;
  override: Omit<OverrideEntry, "id" | "at" | "job" | "jobLabel" | "area" | "areaLabel"> | null;
}

function inspectProposal(p: LedgerProposalRow): ProposalStats {
  const o = (p.ops && typeof p.ops === "object" ? p.ops : {}) as Record<string, unknown>;
  const decision = (o.decision && typeof o.decision === "object" ? o.decision : null) as Record<
    string,
    unknown
  > | null;
  const proposalReason =
    cleanText(o.reason) ?? cleanText(o.title) ?? cleanText(o.chapterTitle) ?? "Proposal";
  const userReason = cleanText(decision?.reason);

  if (isEvolutionProposal(o)) {
    const rejected = p.status === "REJECTED" || decision?.choice === "reject";
    return {
      accepted: rejected ? 0 : 1,
      rejected: rejected ? 1 : 0,
      override: rejected
        ? {
            kind: "rejected",
            proposalReason,
            userReason,
            summary: `${cleanText(o.signal) ?? "Signal"} dismissed`,
          }
        : null,
    };
  }

  if (isBuildsProposal(o)) {
    const builds = Array.isArray(o.builds) ? o.builds : [];
    const total = o.kind === "structure" ? 1 : Math.max(1, builds.length);
    if (p.status === "REJECTED") {
      return {
        accepted: 0,
        rejected: total,
        override: {
          kind: "rejected",
          proposalReason,
          userReason,
          summary:
            o.kind === "structure"
              ? `3D model for ${cleanText(o.buildKey) ?? "build"} rejected`
              : `${total} build draft(s) rejected`,
        },
      };
    }
    const kept =
      o.kind === "structure"
        ? 1
        : Array.isArray(decision?.accepted)
          ? Math.min(total, decision.accepted.length)
          : total;
    const dropped = total - kept;
    return {
      accepted: kept,
      rejected: dropped,
      override:
        dropped > 0
          ? {
              kind: "partial",
              proposalReason,
              userReason,
              summary: `Accepted ${kept} of ${total} build drafts`,
            }
          : null,
    };
  }

  const changes = Array.isArray(o.changes) ? o.changes : [];
  const total = changes.length;
  if (!total) return { accepted: 0, rejected: 0, override: null };

  if (p.status === "REJECTED") {
    return {
      accepted: 0,
      rejected: total,
      override: {
        kind: "rejected",
        proposalReason,
        userReason,
        summary: summarizeChangesList(changes),
      },
    };
  }

  const kept = inForce({ ...o, changes }).length;
  const dropped = Math.max(0, total - kept);
  const undoneCount = Array.isArray(o.undone) ? o.undone.length : 0;
  const editedArr = Array.isArray(decision?.edited) ? decision.edited : [];

  let override: ProposalStats["override"] = null;
  if (undoneCount > 0) {
    override = {
      kind: "undone",
      proposalReason,
      userReason: userReason ?? "Undone after apply",
      summary: `${undoneCount} of ${total} change(s) undone`,
    };
  } else if (editedArr.length > 0) {
    const fields = [
      ...new Set(
        editedArr.flatMap((e) =>
          Array.isArray((e as { fields?: unknown }).fields)
            ? ((e as { fields: unknown[] }).fields as string[])
            : [],
        ),
      ),
    ];
    override = {
      kind: "edited",
      proposalReason,
      userReason:
        userReason ?? (fields.length ? `Edited ${fields.join(", ")}` : "Edited before accept"),
      summary: `${kept} of ${total} kept with edits`,
    };
  } else if (dropped > 0) {
    override = {
      kind: "partial",
      proposalReason,
      userReason,
      summary: `Accepted ${kept} of ${total} changes`,
    };
  }

  return { accepted: kept, rejected: dropped, override };
}

/** Pure aggregation of AI runs, proposals, check-ins, and pace snapshots for the Ledger dashboard. */
export function summarizeLedger(input: {
  days: LedgerWindow;
  now: Date;
  autonomy: AutonomySettings;
  runs: readonly LedgerRunRow[];
  proposals: readonly LedgerProposalRow[];
  blocks: readonly LedgerBlockRow[];
  paceSnapshots: readonly LedgerPaceSnapshot[];
}): LedgerSummary {
  const { days, autonomy, runs, proposals, blocks, paceSnapshots } = input;

  type JobAcc = {
    runs: number;
    okRuns: number;
    failedRuns: number;
    accepted: number;
    rejected: number;
    weekPct: number;
    costUsd: number;
    tokens: number;
  };
  const jobMap = new Map<string, JobAcc>();
  const getJob = (job: string): JobAcc => {
    let cur = jobMap.get(job);
    if (!cur) {
      cur = {
        runs: 0,
        okRuns: 0,
        failedRuns: 0,
        accepted: 0,
        rejected: 0,
        weekPct: 0,
        costUsd: 0,
        tokens: 0,
      };
      jobMap.set(job, cur);
    }
    return cur;
  };

  for (const r of runs) {
    const j = getJob(r.job);
    j.runs += 1;
    if (r.outcome === "OK") j.okRuns += 1;
    else if (r.outcome === "FAILED") j.failedRuns += 1;
    if (r.weekPctBefore != null && r.weekPctAfter != null && r.weekPctAfter > r.weekPctBefore) {
      j.weekPct += r.weekPctAfter - r.weekPctBefore;
    }
    if (r.costUsdEstimate != null && r.costUsdEstimate > 0) j.costUsd += r.costUsdEstimate;
    j.tokens += (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
  }

  const areaMap = new Map<string, { accepted: number; rejected: number }>();
  const getArea = (area: string) => {
    let cur = areaMap.get(area);
    if (!cur) {
      cur = { accepted: 0, rejected: 0 };
      areaMap.set(area, cur);
    }
    return cur;
  };

  const overrides: OverrideEntry[] = [];

  for (const p of proposals) {
    if (p.status !== "APPLIED" && p.status !== "REJECTED") continue;
    const stats = inspectProposal(p);
    const job = proposalJob(p);
    const area = proposalArea(p);
    const j = getJob(job);
    j.accepted += stats.accepted;
    j.rejected += stats.rejected;
    const a = getArea(area);
    a.accepted += stats.accepted;
    a.rejected += stats.rejected;

    if (stats.override) {
      overrides.push({
        id: p.id,
        at: (p.decidedAt ?? p.createdAt).toISOString(),
        job,
        jobLabel: jobLabel(job),
        area,
        areaLabel: areaLabel(area),
        ...stats.override,
      });
    }
  }

  overrides.sort((a, b) => b.at.localeCompare(a.at));

  const byJob: JobLedger[] = [...jobMap.entries()]
    .map(([job, v]) => {
      const totalDecisions = v.accepted + v.rejected;
      return {
        job,
        label: jobLabel(job),
        runs: v.runs,
        okRuns: v.okRuns,
        failedRuns: v.failedRuns,
        accepted: v.accepted,
        rejected: v.rejected,
        rate: totalDecisions > 0 ? v.accepted / totalDecisions : null,
        weekPct: Math.round(v.weekPct * 100) / 100,
        costUsd: Math.round(v.costUsd * 10_000) / 10_000,
        tokens: v.tokens,
        weekPctPerAccepted: v.accepted > 0 ? v.weekPct / v.accepted : null,
        costUsdPerAccepted: v.accepted > 0 ? v.costUsd / v.accepted : null,
        tokensPerAccepted: v.accepted > 0 ? Math.round(v.tokens / v.accepted) : null,
      };
    })
    .sort((a, b) => b.accepted + b.rejected - (a.accepted + a.rejected) || b.runs - a.runs);

  const byArea: AreaLedger[] = [...areaMap.entries()]
    .map(([area, v]) => {
      const total = v.accepted + v.rejected;
      return {
        area,
        label: areaLabel(area),
        level: levelOf(autonomy, area).level,
        accepted: v.accepted,
        rejected: v.rejected,
        rate: total > 0 ? v.accepted / total : null,
      };
    })
    .sort((a, b) => b.accepted + b.rejected - (a.accepted + a.rejected));

  // Estimate accuracy from completed tasks and their DONE blocks.
  const byTask = new Map<string, { area: string; estimatedMin: number; actualMin: number }>();
  for (const b of blocks) {
    if (b.status !== "DONE" || !b.task || b.task.status !== "DONE") continue;
    if (!b.task.estimateMin || b.task.estimateMin <= 0) continue;
    const actual =
      b.doneMin != null && b.doneMin > 0
        ? b.doneMin
        : Math.max(0, Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000));
    if (actual <= 0) continue;
    const cur = byTask.get(b.task.id);
    if (cur) cur.actualMin += actual;
    else {
      byTask.set(b.task.id, {
        area: areaOf(b.task),
        estimatedMin: b.task.estimateMin,
        actualMin: actual,
      });
    }
  }

  const accMap = new Map<
    string,
    { tasks: number; within25: number; estimatedMin: number; actualMin: number }
  >();
  for (const t of byTask.values()) {
    const cur = accMap.get(t.area) ?? { tasks: 0, within25: 0, estimatedMin: 0, actualMin: 0 };
    cur.tasks += 1;
    if (Math.abs(t.actualMin - t.estimatedMin) <= Math.max(10, t.estimatedMin * 0.25)) {
      cur.within25 += 1;
    }
    cur.estimatedMin += t.estimatedMin;
    cur.actualMin += t.actualMin;
    accMap.set(t.area, cur);
  }

  const accuracy: AreaAccuracy[] = [...accMap.entries()]
    .map(([area, v]) => ({
      area,
      label: areaLabel(area),
      tasks: v.tasks,
      within25: v.within25,
      accuracyPct: Math.round((v.within25 / v.tasks) * 100),
      estimatedMin: v.estimatedMin,
      actualMin: v.actualMin,
      paceRatio: v.estimatedMin > 0 ? Math.round((v.actualMin / v.estimatedMin) * 100) / 100 : 1,
    }))
    .sort((a, b) => b.tasks - a.tasks);

  // Latest pace:* snapshot per series (from 7.3 when available).
  const latestPace = new Map<string, LedgerPaceSnapshot>();
  for (const s of paceSnapshots) {
    if (!s.series.startsWith("pace:") || s.series === "pace:__run") continue;
    const prev = latestPace.get(s.series);
    if (!prev || s.at > prev.at) latestPace.set(s.series, s);
  }
  const paces: PaceEntry[] = [...latestPace.values()]
    .map((s) => {
      const key = s.series.slice("pace:".length);
      const parts = key.split(":");
      const label =
        key === "overall"
          ? "Overall"
          : parts.length === 3
            ? `${areaLabel(`${parts[0]}:${parts[1]}`)} · ${parts[2]}`
            : key.startsWith("planner:")
              ? `Planner · ${key.slice("planner:".length)}`
              : areaLabel(key);
      return { key, label, ratio: s.value, at: s.at.toISOString() };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const accepted = byJob.reduce((s, j) => s + j.accepted, 0);
  const rejected = byJob.reduce((s, j) => s + j.rejected, 0);
  const weekPct = byJob.reduce((s, j) => s + j.weekPct, 0);
  const costUsd = byJob.reduce((s, j) => s + j.costUsd, 0);
  const tokens = byJob.reduce((s, j) => s + j.tokens, 0);
  const accTasks = accuracy.reduce((s, a) => s + a.tasks, 0);
  const accWithin = accuracy.reduce((s, a) => s + a.within25, 0);

  return {
    days,
    totals: {
      runs: runs.length,
      accepted,
      rejected,
      rate: accepted + rejected > 0 ? accepted / (accepted + rejected) : null,
      weekPct: Math.round(weekPct * 100) / 100,
      costUsd: Math.round(costUsd * 10_000) / 10_000,
      tokens,
      weekPctPerAccepted: accepted > 0 ? weekPct / accepted : null,
      costUsdPerAccepted: accepted > 0 ? costUsd / accepted : null,
      tokensPerAccepted: accepted > 0 ? Math.round(tokens / accepted) : null,
      accuracyPct: accTasks > 0 ? Math.round((accWithin / accTasks) * 100) : null,
      accuracyTasks: accTasks,
      overrides: overrides.length,
    },
    byJob,
    byArea,
    accuracy,
    paces,
    overrides: overrides.slice(0, 100),
  };
}

/** Loads the ledger dashboard data for `accountId` over the last `days` days (RLS). */
export async function loadLedger(
  db: Db,
  accountId: string,
  days: LedgerWindow = DEFAULT_LEDGER_WINDOW,
  now = new Date(),
): Promise<LedgerSummary> {
  const from = new Date(now.getTime() - days * DAY_MS);
  return asAccount(db, accountId, async (tx) => {
    const [account, runs, proposals, blocks, paceSnapshots] = await Promise.all([
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { autonomy: true } }),
      tx.aiRun.findMany({
        where: { accountId, queuedAt: { gte: from, lte: now } },
        orderBy: { queuedAt: "desc" },
        take: 1000,
        select: {
          id: true,
          job: true,
          provider: true,
          model: true,
          effort: true,
          outcome: true,
          weekPctBefore: true,
          weekPctAfter: true,
          costUsdEstimate: true,
          inputTokens: true,
          outputTokens: true,
          durationMs: true,
          queuedAt: true,
        },
      }),
      tx.proposal.findMany({
        where: {
          accountId,
          status: { in: ["APPLIED", "REJECTED"] },
          createdAt: { gte: from, lte: now },
        },
        orderBy: { createdAt: "desc" },
        take: 1000,
        select: {
          id: true,
          area: true,
          status: true,
          autonomy: true,
          ops: true,
          createdAt: true,
          decidedAt: true,
          aiRun: { select: { id: true, job: true } },
        },
      }),
      tx.block.findMany({
        where: { dayPlan: { accountId }, status: "DONE", startsAt: { gte: from, lte: now } },
        take: 2000,
        select: {
          startsAt: true,
          endsAt: true,
          status: true,
          doneMin: true,
          task: {
            select: {
              id: true,
              title: true,
              gameKey: true,
              project: true,
              estimateMin: true,
              status: true,
            },
          },
        },
      }),
      tx.metricSnapshot.findMany({
        where: { accountId, series: { startsWith: "pace:" }, at: { gte: from, lte: now } },
        orderBy: { at: "desc" },
        take: 200,
        select: { series: true, value: true, at: true },
      }),
    ]);

    return summarizeLedger({
      days,
      now,
      autonomy: readAutonomy(account.autonomy),
      runs,
      proposals,
      blocks,
      paceSnapshots,
    });
  });
}
