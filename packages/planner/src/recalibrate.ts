// Weekly estimate recalibration (7.3): measures your pace per kind of step from check-ins,
// play sessions and partly done blocks, then drafts `set_estimate` proposals (applied at once at
// L2 with Undo, waiting at L1 or when a task is locked). Pure rules, no AI.
import { areaLabel, areaOf, type Change } from "./autonomy";
import { sessionMinutes } from "./checkin";
import type { AreaPace, SessionRecord } from "./evolution";
import { dayIn, wallClock, weekday } from "./time";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Lookback window for pace samples, in days. */
export const PACE_WINDOW_DAYS = 28;
/** Minimum completed samples and estimated minutes before recalibrating a step kind or area. */
export const MIN_PACE_SAMPLES = 3;
export const MIN_PACE_ESTIMATE_MIN = 60;
/** Clamp pace ratio so one outlier task never distorts a week of estimates. */
export const PACE_MIN = 0.25;
export const PACE_MAX = 4.0;
/** Only update an estimate when it shifts by at least 15% and 10 minutes. */
export const MIN_SHIFT_PCT = 0.15;
export const MIN_SHIFT_MIN = 10;
export const ESTIMATE_FLOOR_MIN = 15;
export const RECALIBRATE_AT_MIN = 3 * 60;
export const RECALIBRATE_COOLDOWN_DAYS = 6;
export const PACE_SERIES_PREFIX = "pace:";
/** Every recalibration proposal's reason starts with this; the store finds earlier ones by it. */
export const RECALIBRATE_REASON = "Weekly estimate recalibration";

export type StepKind = "drill" | "camo" | "build" | "grind" | "quest" | "chore" | "general";

const KIND_PATTERNS: readonly [StepKind, RegExp][] = [
  ["drill", /\b(drill|aim|warmup|warm-up|practice|retakes?|smoke|lineup)\b/i],
  ["camo", /\b(camo|gold|platinum|diamond|headshots?|longshots?|hipfire)\b/i],
  ["build", /\b(build|setup|automation|reactor|storage|factory|smelter|machine)\b/i],
  ["grind", /\b(grind|farm|collectibles?|trophies|trophy|stunt|kills?|xp)\b/i],
  ["quest", /\b(quest|chapter|mission|story|advancement|boss|dungeon)\b/i],
  ["chore", /\b(fix|clean|update|review|import|chore|refactor|test)\b/i],
];

export interface PaceTask {
  id: string;
  title: string;
  gameKey: string | null;
  project: string | null;
  nodeId?: string | null;
  estimateMin: number | null;
  status: string;
  locked?: boolean;
}

export interface PaceBlock {
  id: string;
  taskId: string | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
  checkedAt: Date | null;
  doneMin: number | null;
  task: PaceTask | null;
}

export interface StepPace extends AreaPace {
  key: string;
  area: string;
  stepKind: StepKind;
  label: string;
}

export interface RecalibrationPlan {
  /** Measured pace per area+kind (and area totals), ready for MetricSnapshot and 7.2. */
  paces: StepPace[];
  /** Area-level paces keyed by area ("game:gta6", "project:...", "planner", "overall"). */
  byArea: Map<string, AreaPace>;
  /** Proposed estimate updates grouped ready for `submitChanges`. */
  changes: Extract<Change, { op: "set_estimate" }>[];
  /** Human-readable summary of what shifted, used as the proposal reason. */
  reason: string;
}

/** Classifies a task into a step kind from its title or pack node id. */
export function stepKindOf(t: Pick<PaceTask, "title" | "nodeId">): StepKind {
  const hay = `${t.title} ${t.nodeId ?? ""}`;
  for (const [kind, re] of KIND_PATTERNS) {
    if (re.test(hay)) return kind;
  }
  return "general";
}

export function stepBucketKey(area: string, kind: StepKind): string {
  return kind === "general" ? area : `${area}:${kind}`;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function roundTo5(min: number): number {
  return Math.max(ESTIMATE_FLOOR_MIN, Math.round(min / 5) * 5);
}

/**
 * Actual minutes a block contributes: explicit check-in `doneMin` (including partly done blocks)
 * wins; otherwise matching PlaySession overlap via `sessionMinutes`, else the planned block length
 * when the block finished (`DONE`).
 */
export function blockActualMinutes(
  b: Pick<PaceBlock, "startsAt" | "endsAt" | "status" | "doneMin" | "task">,
  sessions: readonly SessionRecord[],
  now: Date,
): number {
  if (b.status !== "DONE") return 0;
  if (b.doneMin != null && b.doneMin > 0) return b.doneMin;
  const gameKey = b.task?.gameKey ?? null;
  const project = b.task?.project ?? null;
  const matched = sessions.filter((s) =>
    gameKey ? s.gameKey === gameKey : project ? s.project === project : false,
  );
  if (matched.length) {
    const seen = sessionMinutes(b, matched, now);
    if (seen !== null && seen > 0) return seen;
  }
  return Math.max(0, Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / MINUTE_MS));
}

/**
 * Measures pace per kind of step (and per area) from check-ins, play sessions and partly done
 * blocks over the lookback window, plus minutes already spent on open tasks.
 */
export function measureStepPace(input: {
  now: Date;
  blocks: readonly PaceBlock[];
  sessions: readonly SessionRecord[];
  windowDays?: number;
}): {
  paces: StepPace[];
  byBucket: Map<string, StepPace>;
  byArea: Map<string, AreaPace>;
  spentByTask: Map<string, number>;
} {
  const { now, blocks, sessions } = input;
  const windowDays = input.windowDays ?? PACE_WINDOW_DAYS;
  const from = now.getTime() - windowDays * DAY_MS;

  const taskTotals = new Map<
    string,
    {
      task: PaceTask;
      actualMin: number;
      latestAt: number;
    }
  >();
  const spentByTask = new Map<string, number>();

  for (const b of blocks) {
    if (!b.task || b.status !== "DONE") continue;
    const actual = blockActualMinutes(b, sessions, now);
    if (actual <= 0) continue;

    // Partly done and finished blocks also tell us how much time an open task already used.
    if (b.task.status === "TODO" || b.task.status === "DOING") {
      spentByTask.set(b.task.id, (spentByTask.get(b.task.id) ?? 0) + actual);
      continue;
    }

    if (b.task.status !== "DONE" || !b.task.estimateMin || b.task.estimateMin <= 0) continue;
    const at = (b.checkedAt ?? b.endsAt).getTime();
    const cur = taskTotals.get(b.task.id);
    if (cur) {
      cur.actualMin += actual;
      cur.latestAt = Math.max(cur.latestAt, at);
    } else {
      taskTotals.set(b.task.id, { task: b.task, actualMin: actual, latestAt: at });
    }
  }

  const buckets = new Map<
    string,
    { area: string; stepKind: StepKind; samples: number; actualMin: number; estimatedMin: number }
  >();
  const add = (area: string, stepKind: StepKind, actualMin: number, estimatedMin: number) => {
    const key = stepBucketKey(area, stepKind);
    const cur = buckets.get(key) ?? { area, stepKind, samples: 0, actualMin: 0, estimatedMin: 0 };
    cur.samples += 1;
    cur.actualMin += actualMin;
    cur.estimatedMin += estimatedMin;
    buckets.set(key, cur);
  };

  for (const item of taskTotals.values()) {
    if (item.latestAt < from || item.latestAt > now.getTime()) continue;
    const area = areaOf(item.task);
    const kind = stepKindOf(item.task);
    const est = item.task.estimateMin!;
    if (kind !== "general") add(area, kind, item.actualMin, est);
    // Always fold into the area bucket as well so sparse sub-kinds fall back to the area.
    add(area, "general", item.actualMin, est);
    add("overall", "general", item.actualMin, est);
  }

  const paces: StepPace[] = [];
  const byBucket = new Map<string, StepPace>();
  const byArea = new Map<string, AreaPace>();

  for (const [key, b] of buckets) {
    const ratio = clamp(b.estimatedMin > 0 ? b.actualMin / b.estimatedMin : 1, PACE_MIN, PACE_MAX);
    const label =
      b.area === "overall"
        ? "Overall"
        : b.stepKind === "general"
          ? areaLabel(b.area)
          : `${areaLabel(b.area)} · ${b.stepKind}`;
    const entry: StepPace = {
      key,
      area: b.area,
      stepKind: b.stepKind,
      label,
      ratio: Math.round(ratio * 1000) / 1000,
      samples: b.samples,
      actualMin: b.actualMin,
      estimatedMin: b.estimatedMin,
    };
    paces.push(entry);
    byBucket.set(key, entry);
    if (b.stepKind === "general") {
      byArea.set(b.area, {
        ratio: entry.ratio,
        samples: entry.samples,
        actualMin: entry.actualMin,
        estimatedMin: entry.estimatedMin,
      });
    }
  }

  paces.sort((a, b) => a.key.localeCompare(b.key));
  return { paces, byBucket, byArea, spentByTask };
}

/**
 * Computes estimate recalibration changes (`set_estimate`) for open tasks whose step kind (or area)
 * has enough measured pace data and shifts meaningfully (>= 15% and >= 10 min).
 */
export function buildRecalibration(input: {
  now: Date;
  blocks: readonly PaceBlock[];
  sessions: readonly SessionRecord[];
  openTasks: readonly PaceTask[];
  /**
   * Tasks a recalibration already touched inside the window (applied, waiting, turned down or
   * undone). Skipped: the same finished quests stay in the 28-day window for four weekly runs, so
   * scaling again would compound the ratio (60 → 90 → 135 → …).
   */
  skipTaskIds?: ReadonlySet<string>;
  windowDays?: number;
}): RecalibrationPlan {
  const { paces, byBucket, byArea, spentByTask } = measureStepPace(input);
  const qualified = (p: StepPace | undefined) =>
    p && p.samples >= MIN_PACE_SAMPLES && p.estimatedMin >= MIN_PACE_ESTIMATE_MIN ? p : null;

  const changes: Extract<Change, { op: "set_estimate" }>[] = [];
  const usedPaces = new Map<string, StepPace>();

  for (const t of input.openTasks) {
    if ((t.status !== "TODO" && t.status !== "DOING") || !t.estimateMin || t.estimateMin <= 0) {
      continue;
    }
    if (input.skipTaskIds?.has(t.id)) continue;
    const area = areaOf(t);
    const kind = stepKindOf(t);
    const pace =
      qualified(byBucket.get(stepBucketKey(area, kind))) ?? qualified(byBucket.get(area));
    if (!pace) continue;

    let scaled = t.estimateMin * pace.ratio;
    const spent = spentByTask.get(t.id) ?? 0;
    // Never propose shrinking a task below what was already worked on partly done blocks.
    if (spent > 0) {
      const floor = spent >= t.estimateMin ? spent + 30 : spent;
      scaled = Math.max(scaled, floor);
    }
    const next = Math.min(100_000, roundTo5(scaled));
    const diff = Math.abs(next - t.estimateMin);
    if (diff < MIN_SHIFT_MIN || diff / t.estimateMin < MIN_SHIFT_PCT) continue;

    changes.push({
      op: "set_estimate",
      taskId: t.id,
      estimateMin: next,
      before: t.estimateMin,
    });
    usedPaces.set(pace.key, pace);
  }

  const parts = [...usedPaces.values()].map(
    (p) => `${p.label} ${Math.round(p.ratio * 100)}% of estimate (${p.samples} quests)`,
  );
  const reason = parts.length
    ? `${RECALIBRATE_REASON}: ${parts.join("; ")}.`
    : `${RECALIBRATE_REASON}.`;

  return { paces, byArea, changes, reason };
}

/**
 * True on Sunday at or after 03:00 in the account's zone (or anytime >= 7 days after the last run
 * if Sunday was missed), provided at least `RECALIBRATE_COOLDOWN_DAYS` have passed.
 */
export function isRecalibrationDue(now: Date, tz: string, lastRunAt: Date | null): boolean {
  const w = wallClock(now, tz);
  if (w.hour * 60 + w.minute < RECALIBRATE_AT_MIN) return false;
  if (lastRunAt) {
    const elapsedDays = (now.getTime() - lastRunAt.getTime()) / DAY_MS;
    if (elapsedDays < RECALIBRATE_COOLDOWN_DAYS) return false;
    if (elapsedDays >= 7) return true;
  }
  // weekday: 0 Monday .. 6 Sunday
  return weekday(dayIn(now, tz)) === 6;
}
