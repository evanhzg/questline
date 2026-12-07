import { pace } from "@questline/ai";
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
}

/** What the "AI budget" widget shows: the governor's mode, both windows and the runner's queue. */
export async function aiBudget(db: Db, accountId: string, now = new Date()): Promise<AiBudget> {
  const [reading, counts] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.usageReading.findFirst({ where: { accountId }, orderBy: { readAt: "desc" } }),
      tx.aiRun.groupBy({
        by: ["outcome"],
        where: { accountId, outcome: { in: ["QUEUED", "AWAITING_APPROVAL", "RUNNING"] } },
        _count: true,
      }),
    ]),
  );
  const p = pace(reading, now);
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
  };
}
