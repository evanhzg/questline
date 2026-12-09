import { pace, readAiSettings } from "@questline/ai";
import { asAccount, type Db } from "@questline/db";

export interface AiBudget {
  mode: "normal" | "lean" | "paused";
  reason: string;
  weekPct: number | null;
  fiveHourPct: number | null;
  passedPct: number | null;
  weekResetsAt: Date | null;
  fiveHourResetsAt: Date | null;
  readAt: Date | null;
  stale: boolean;
  queued: number;
  awaitingApproval: number;
  running: number;
  /** The newest entries of the run ledger. */
  recent: { id: string; job: string; outcome: string; at: Date }[];
}

/** What the "AI budget" widget shows: the governor's mode, both windows and the runner's queue. */
export async function aiBudget(db: Db, accountId: string, now = new Date()): Promise<AiBudget> {
  const [reading, counts, runs, account] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.usageReading.findFirst({ where: { accountId }, orderBy: { readAt: "desc" } }),
      tx.aiRun.groupBy({
        by: ["outcome"],
        where: { accountId, outcome: { in: ["QUEUED", "AWAITING_APPROVAL", "RUNNING"] } },
        _count: true,
      }),
      tx.aiRun.findMany({
        where: { accountId },
        orderBy: { queuedAt: "desc" },
        take: 3,
        select: { id: true, job: true, outcome: true, queuedAt: true, finishedAt: true },
      }),
      tx.account.findUnique({ where: { id: accountId }, select: { ai: true } }),
    ]),
  );
  // The mode under the owner's limits (4.3), as the runner sees it.
  const p = pace(reading, now, readAiSettings(account?.ai).usage);
  const count = (o: string) => counts.find((c) => c.outcome === o)?._count ?? 0;
  return {
    mode: p.mode,
    reason: p.reason,
    weekPct: p.weekPct,
    fiveHourPct: p.fiveHourPct,
    passedPct: p.passedPct,
    weekResetsAt: p.weekResetsAt,
    fiveHourResetsAt: p.fiveHourResetsAt,
    readAt: p.readAt,
    stale: p.stale,
    queued: count("QUEUED"),
    awaitingApproval: count("AWAITING_APPROVAL"),
    running: count("RUNNING"),
    recent: runs.map((r) => ({
      id: r.id,
      job: r.job,
      outcome: r.outcome,
      at: r.finishedAt ?? r.queuedAt,
    })),
  };
}
