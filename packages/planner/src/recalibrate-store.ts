// Database store for weekly estimate recalibration (7.3).
// Measures pace per kind of step from check-ins, play sessions and partly done blocks as the
// account (RLS), records `pace:*` snapshots in MetricSnapshot, submits `set_estimate` changes
// through 7.1's `submitChanges` gate (so L2 applies at once with Undo and L1/locked wait), and
// re-packs when L2 updates estimates.
import { asAccount, type Db } from "@questline/db";
import { readOps, submitChanges } from "./autonomy";
import type { SessionRecord } from "./evolution";
import {
  buildRecalibration,
  isRecalibrationDue,
  MIN_PACE_SAMPLES,
  PACE_SERIES_PREFIX,
  PACE_WINDOW_DAYS,
  RECALIBRATE_REASON,
  type PaceBlock,
  type PaceTask,
} from "./recalibrate";
import { accountZone, packPlan, type PackSummary } from "./store";

const DAY_MS = 86_400_000;
const RUN_MARKER_SERIES = `${PACE_SERIES_PREFIX}__run`;

export interface RecalibrateResult {
  paces: number;
  proposed: number;
  applied: number;
  waiting: number;
  refused: number;
  appliedIds: string[];
  waitingIds: string[];
  replanned?: PackSummary;
}

/**
 * Runs estimate recalibration for `accountId` right now: measures pace, writes `pace:*` snapshots,
 * submits `set_estimate` changes through `submitChanges`, and re-packs when any change applied.
 */
export async function recalibrateEstimates(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<RecalibrateResult> {
  const since = new Date(now.getTime() - PACE_WINDOW_DAYS * DAY_MS);

  const outcome = await asAccount(db, accountId, async (tx) => {
    const [blocks, sessions, openTasks, earlier] = await Promise.all([
      tx.block.findMany({
        where: {
          dayPlan: { accountId },
          status: "DONE",
          startsAt: { gte: since, lte: now },
        },
        include: {
          task: {
            select: {
              id: true,
              title: true,
              gameKey: true,
              project: true,
              nodeId: true,
              estimateMin: true,
              status: true,
              locked: true,
            },
          },
        },
        orderBy: { startsAt: "asc" },
        take: 2000,
      }),
      tx.playSession.findMany({
        where: { accountId, startedAt: { gte: since, lte: now } },
        orderBy: { startedAt: "asc" },
        take: 1000,
        select: {
          id: true,
          gameKey: true,
          project: true,
          startedAt: true,
          endedAt: true,
          detectedBy: true,
        },
      }),
      tx.task.findMany({
        where: {
          accountId,
          status: { in: ["TODO", "DOING"] },
          estimateMin: { not: null },
        },
        select: {
          id: true,
          title: true,
          gameKey: true,
          project: true,
          nodeId: true,
          estimateMin: true,
          status: true,
          locked: true,
        },
        take: 500,
      }),
      // Earlier recalibrations still inside the window, whatever became of them.
      tx.proposal.findMany({
        where: {
          accountId,
          createdAt: { gte: since },
          ops: { path: ["reason"], string_starts_with: RECALIBRATE_REASON },
        },
        select: { ops: true },
        take: 200,
      }),
    ]);
    const skipTaskIds = new Set(
      earlier.flatMap((p) =>
        (readOps(p.ops)?.changes ?? []).flatMap((c) => (c.op === "set_estimate" ? [c.taskId] : [])),
      ),
    );

    const plan = buildRecalibration({
      skipTaskIds,
      now,
      blocks: blocks as PaceBlock[],
      sessions: sessions as SessionRecord[],
      openTasks: openTasks as PaceTask[],
    });

    const snapshots = plan.paces
      .filter((p) => p.samples >= MIN_PACE_SAMPLES)
      .map((p) => ({
        accountId,
        series: `${PACE_SERIES_PREFIX}${p.key}`,
        value: p.ratio,
        at: now,
      }));
    // Always write the run marker so weekly cooldown holds even in quiet weeks.
    snapshots.push({ accountId, series: RUN_MARKER_SERIES, value: plan.changes.length, at: now });
    await tx.metricSnapshot.createMany({ data: snapshots });

    if (!plan.changes.length) {
      return {
        paces: plan.paces.filter((p) => p.samples >= MIN_PACE_SAMPLES).length,
        proposed: 0,
        applied: 0,
        waiting: 0,
        refused: 0,
        appliedIds: [],
        waitingIds: [],
      };
    }

    const res = await submitChanges(
      tx,
      accountId,
      { reason: plan.reason, changes: plan.changes, runId: null },
      now,
    );
    return {
      paces: plan.paces.filter((p) => p.samples >= MIN_PACE_SAMPLES).length,
      proposed: plan.changes.length,
      applied: res.applied,
      waiting: res.waiting,
      refused: res.refused.length,
      appliedIds: res.appliedIds,
      waitingIds: res.waitingIds,
    };
  });

  const replanned = outcome.applied > 0 ? await packPlan(db, accountId, now) : undefined;
  return { ...outcome, ...(replanned ? { replanned } : {}) };
}

/** Timestamp of the last recalibration run recorded in MetricSnapshot, or null. */
export async function lastRecalibrationAt(db: Db, accountId: string): Promise<Date | null> {
  const row = await asAccount(db, accountId, (tx) =>
    tx.metricSnapshot.findFirst({
      where: { accountId, series: { startsWith: PACE_SERIES_PREFIX } },
      orderBy: { at: "desc" },
      select: { at: true },
    }),
  );
  return row?.at ?? null;
}

/**
 * Runs weekly estimate recalibration when due (Sunday 03:00+ local, or catch-up after > 7 days),
 * respecting the cooldown window. Returns null when not due yet.
 */
export async function weeklyRecalibrate(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<RecalibrateResult | null> {
  const [{ tz }, lastAt] = await Promise.all([
    accountZone(db, accountId),
    lastRecalibrationAt(db, accountId),
  ]);
  if (!isRecalibrationDue(now, tz, lastAt)) return null;
  return recalibrateEstimates(db, accountId, now);
}
