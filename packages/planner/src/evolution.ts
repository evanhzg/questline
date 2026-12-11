// Evolution signals (7.2): plateau, acceleration, fatigue and drift, detected purely by rules
// from MetricSnapshot rows, PlaySession rows, Block check-ins/skips and open Tasks. Each signal
// builds a proposal that cites its measured evidence. No AI is called here.
import type { PlanSettings } from "./settings";
import { wallClock } from "./time";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export const EVOLUTION_KIND = "evolution";

export type SignalKind = "plateau" | "acceleration" | "fatigue" | "drift";

export interface MetricPoint {
  series: string;
  value: number;
  at: Date;
}

export interface SessionRecord {
  id: string;
  gameKey: string | null;
  project: string | null;
  startedAt: Date;
  endedAt: Date | null;
  detectedBy: string;
  debrief?: unknown;
}

export interface BlockRecord {
  id: string;
  taskId: string | null;
  kind: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  checkedAt: Date | null;
  doneMin: number | null;
  task: {
    id: string;
    title: string;
    gameKey: string | null;
    project: string | null;
    estimateMin: number | null;
    priority: number;
    dueAt: Date | null;
    status: string;
  } | null;
}

export interface OpenTaskRecord {
  id: string;
  title: string;
  gameKey: string | null;
  project: string | null;
  status: string;
  estimateMin: number | null;
  priority: number;
  dueAt: Date | null;
}

export interface AreaPace {
  ratio: number;
  samples: number;
  actualMin: number;
  estimatedMin: number;
}

export interface EvolutionInput {
  now: Date;
  timezone: string;
  settings: PlanSettings;
  metrics: readonly MetricPoint[];
  sessions: readonly SessionRecord[];
  blocks: readonly BlockRecord[];
  openTasks: readonly OpenTaskRecord[];
  /** Optional measured pace per area key ("game:x", "project:y", "overall") from 7.3 or metrics. */
  paceByArea?: ReadonlyMap<string, AreaPace>;
  hiddenGames?: readonly string[];
}

export interface SignalEvidence {
  summary: string;
  metrics: { label: string; value: string }[];
  windowDays: number;
  subjectKey: string;
}

export type EvolutionAction =
  | {
      op: "create_task";
      task: {
        title: string;
        detail: string;
        gameKey: string | null;
        project: string | null;
        estimateMin: number;
        priority: number;
      };
    }
  | {
      op: "pull_goals";
      areaLabel: string;
      tasks: {
        taskId: string;
        title: string;
        dueAt: string | null;
        proposedDueAt: string | null;
        priority: number;
        proposedPriority: number;
      }[];
    }
  | {
      op: "tune_planner";
      before: Partial<PlanSettings>;
      after: Partial<PlanSettings>;
    }
  | {
      op: "drift_question";
      activityLabel: string;
      gameKey: string | null;
      project: string | null;
      suggestedTask: {
        title: string;
        detail: string;
        gameKey: string | null;
        project: string | null;
        estimateMin: number;
        priority: number;
      };
    };

export interface EvolutionSignal {
  signal: SignalKind;
  subjectKey: string;
  title: string;
  reason: string;
  evidence: SignalEvidence;
  action: EvolutionAction;
}

export const COOLDOWN_DAYS: Record<SignalKind, number> = {
  plateau: 7,
  acceleration: 7,
  fatigue: 3,
  drift: 7,
};

const GAME_NAMES: Record<string, string> = {
  mw4: "COD MW4",
  gta6: "GTA 6",
  cs2: "CS2",
  atmons: "All the Mons",
  vanilla: "Minecraft Vanilla",
  atm10tts: "ATM10 TTS",
  homestead: "Homestead",
  allofcreate: "All of Create",
};

const KNOWN_GAMES = new Set(Object.keys(GAME_NAMES));

function gameLabel(gameKey: string | null, project: string | null): string {
  if (gameKey) return GAME_NAMES[gameKey] ?? gameKey;
  if (project) return project;
  return "General";
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function avg(nums: readonly number[]): number {
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function sessionDurationMin(s: SessionRecord, now: Date): number {
  const end = Math.min((s.endedAt ?? now).getTime(), now.getTime());
  const raw = Math.round((end - s.startedAt.getTime()) / MINUTE_MS);
  // Ignore tiny accidental triggers (<5 min) and cap runaway unclosed sessions at 12 hours.
  if (raw < 5) return 0;
  return Math.min(raw, 12 * 60);
}

function blockDurationMin(b: BlockRecord): number {
  if (b.doneMin != null && b.doneMin > 0) return b.doneMin;
  return Math.max(0, Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / MINUTE_MS));
}

function seriesGameKey(series: string): string | null {
  const prefix = series.split(/[:./]/, 1)[0]?.toLowerCase() ?? "";
  return KNOWN_GAMES.has(prefix) ? prefix : null;
}

function seriesLabel(series: string): string {
  const parts = series.split(/[:./]/).filter(Boolean);
  if (parts.length >= 2) {
    const game = GAME_NAMES[parts[0]!.toLowerCase()] ?? parts[0]!;
    return `${game} ${parts.slice(1).join(" ")}`;
  }
  return series;
}

/**
 * Plateau: a metric flat for two weeks (14 days) despite practice.
 * Requires >= 4 points spanning >= 10 days, relative shift <= 3% between halves, spread <= 6%,
 * and at least 3 practice sessions/blocks totaling >= 120 min in those 14 days.
 */
export function detectPlateau(input: EvolutionInput): EvolutionSignal[] {
  const { now, metrics, sessions, blocks } = input;
  const from = now.getTime() - 14 * DAY_MS;
  const bySeries = new Map<string, MetricPoint[]>();

  for (const m of metrics) {
    if (m.series.startsWith("pace:") || m.series.startsWith("pace.")) continue;
    const t = m.at.getTime();
    if (t < from || t > now.getTime() || !Number.isFinite(m.value)) continue;
    const list = bySeries.get(m.series) ?? [];
    list.push(m);
    bySeries.set(m.series, list);
  }

  const out: EvolutionSignal[] = [];
  for (const [series, pts] of bySeries) {
    pts.sort((a, b) => a.at.getTime() - b.at.getTime());
    if (pts.length < 4) continue;
    const spanDays = (pts[pts.length - 1]!.at.getTime() - pts[0]!.at.getTime()) / DAY_MS;
    if (spanDays < 10) continue;

    const gameKey = seriesGameKey(series);
    const matchingSessions = sessions.filter((s) => {
      const t = s.startedAt.getTime();
      if (t < from || t > now.getTime()) return false;
      if (sessionDurationMin(s, now) === 0) return false;
      return !gameKey || s.gameKey === gameKey;
    });
    const matchingBlocks = blocks.filter((b) => {
      const t = b.startsAt.getTime();
      if (t < from || t > now.getTime() || b.status !== "DONE" || !b.task) return false;
      return !gameKey || b.task.gameKey === gameKey;
    });

    const sessionMin = matchingSessions.reduce((sum, s) => sum + sessionDurationMin(s, now), 0);
    const blockMin = matchingBlocks.reduce((sum, b) => sum + blockDurationMin(b), 0);
    const practiceCount = Math.max(matchingSessions.length, matchingBlocks.length);
    const practiceMin = Math.max(sessionMin, blockMin);
    if (practiceCount < 3 || practiceMin < 120) continue;

    const midTime =
      pts[0]!.at.getTime() + (pts[pts.length - 1]!.at.getTime() - pts[0]!.at.getTime()) / 2;
    let firstHalf = pts.filter((p) => p.at.getTime() < midTime).map((p) => p.value);
    let secondHalf = pts.filter((p) => p.at.getTime() >= midTime).map((p) => p.value);
    if (!firstHalf.length || !secondHalf.length) {
      const midIdx = Math.floor(pts.length / 2);
      firstHalf = pts.slice(0, midIdx).map((p) => p.value);
      secondHalf = pts.slice(midIdx).map((p) => p.value);
    }

    const mean1 = avg(firstHalf);
    const mean2 = avg(secondHalf);
    const meanAll = avg(pts.map((p) => p.value));
    const minVal = Math.min(...pts.map((p) => p.value));
    const maxVal = Math.max(...pts.map((p) => p.value));
    const denom = Math.max(Math.abs(mean1), 1);
    const relChange = Math.abs(mean2 - mean1) / denom;
    const spread = (maxVal - minVal) / Math.max(Math.abs(meanAll), 1);
    if (relChange > 0.03 || spread > 0.06) continue;

    const label = seriesLabel(series);
    const pct = round1(((mean2 - mean1) / denom) * 100);
    const pctLabel = `${pct >= 0 ? "+" : ""}${pct}%`;
    const summary = `${label} stayed flat over ${Math.round(spanDays)} days (${round1(mean1)} → ${round1(mean2)}, ${pctLabel}) despite ${practiceCount} sessions (${practiceMin} min).`;
    const subjectKey = `plateau:${series}`;

    out.push({
      signal: "plateau",
      subjectKey,
      title: `Plateau on ${label}`,
      reason: summary,
      evidence: {
        summary,
        windowDays: 14,
        subjectKey,
        metrics: [
          { label: "First week avg", value: String(round1(mean1)) },
          { label: "Second week avg", value: String(round1(mean2)) },
          { label: "Readings", value: `${pts.length} over ${Math.round(spanDays)} d` },
          { label: "Practice", value: `${practiceCount} sessions · ${practiceMin} min` },
        ],
      },
      action: {
        op: "create_task",
        task: {
          title: `Focused drill to break ${label} plateau`,
          detail: `${summary} Try a dedicated 30 min drill or targeted focus instead of regular matches.`,
          gameKey,
          project: null,
          estimateMin: 30,
          priority: 2,
        },
      },
    });
  }
  return out;
}

function areaKeyOf(gameKey: string | null, project: string | null): string {
  if (gameKey) return `game:${gameKey}`;
  if (project) return `project:${project}`;
  return "overall";
}

function matchesArea(
  t: { gameKey: string | null; project: string | null },
  areaKey: string,
): boolean {
  if (areaKey === "overall") return true;
  if (areaKey.startsWith("game:")) return t.gameKey === areaKey.slice(5);
  if (areaKey.startsWith("project:")) return t.project === areaKey.slice(8);
  return false;
}

/** Computes measured pace per area from completed tasks and their DONE blocks in the last 14 days. */
export function measurePaceByArea(
  blocks: readonly BlockRecord[],
  now: Date,
): Map<string, AreaPace> {
  const from = now.getTime() - 14 * DAY_MS;
  const byTask = new Map<
    string,
    { areaKey: string; estimatedMin: number; actualMin: number; latestAt: number }
  >();

  for (const b of blocks) {
    if (b.status !== "DONE" || !b.checkedAt || !b.task) continue;
    if (b.task.status !== "DONE" || !b.task.estimateMin || b.task.estimateMin <= 0) continue;
    const actual = blockDurationMin(b);
    if (actual <= 0) continue;
    const prev = byTask.get(b.task.id);
    const checkedMs = b.checkedAt.getTime();
    if (prev) {
      prev.actualMin += actual;
      prev.latestAt = Math.max(prev.latestAt, checkedMs);
    } else {
      byTask.set(b.task.id, {
        areaKey: areaKeyOf(b.task.gameKey, b.task.project),
        estimatedMin: b.task.estimateMin,
        actualMin: actual,
        latestAt: checkedMs,
      });
    }
  }

  const acc = new Map<string, { samples: number; actualMin: number; estimatedMin: number }>();
  const add = (key: string, actual: number, est: number) => {
    const cur = acc.get(key) ?? { samples: 0, actualMin: 0, estimatedMin: 0 };
    cur.samples += 1;
    cur.actualMin += actual;
    cur.estimatedMin += est;
    acc.set(key, cur);
  };

  for (const item of byTask.values()) {
    if (item.latestAt < from || item.latestAt > now.getTime()) continue;
    add(item.areaKey, item.actualMin, item.estimatedMin);
    if (item.areaKey !== "overall") add("overall", item.actualMin, item.estimatedMin);
  }

  const out = new Map<string, AreaPace>();
  for (const [key, v] of acc) {
    out.set(key, {
      ratio: v.estimatedMin > 0 ? v.actualMin / v.estimatedMin : 1,
      samples: v.samples,
      actualMin: v.actualMin,
      estimatedMin: v.estimatedMin,
    });
  }
  return out;
}

/**
 * Acceleration: pace well above the estimates (ratio <= 0.75, i.e. >= 25% faster) over >= 3
 * completed quests and >= 120 estimated minutes. Proposes pulling due dates forward and raising priority.
 */
export function detectAcceleration(input: EvolutionInput): EvolutionSignal[] {
  const paceMap = input.paceByArea ?? measurePaceByArea(input.blocks, input.now);
  // Check specific areas first; fall back to "overall" only when no specific area qualified.
  const entries = [...paceMap.entries()].sort(([a], [b]) =>
    a === "overall" ? 1 : b === "overall" ? -1 : a.localeCompare(b),
  );

  const out: EvolutionSignal[] = [];
  let specificFound = false;

  for (const [areaKey, pace] of entries) {
    if (areaKey === "overall" && specificFound) continue;
    if (pace.samples < 3 || pace.estimatedMin < 120 || pace.ratio > 0.75 || pace.ratio <= 0) {
      continue;
    }

    const candidates = input.openTasks
      .filter((t) => matchesArea(t, areaKey))
      .sort(
        (a, b) =>
          (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
          b.priority - a.priority,
      );

    const updates = candidates
      .map((t) => {
        const currentDue = t.dueAt ? t.dueAt.toISOString() : null;
        let proposedDue = currentDue;
        if (t.dueAt) {
          const leftMs = t.dueAt.getTime() - input.now.getTime();
          if (leftMs > 2 * DAY_MS) {
            // Pull due date closer in proportion to measured pace, rounded to whole days.
            const targetDays = Math.max(
              1,
              Math.round((leftMs * Math.max(0.6, pace.ratio)) / DAY_MS),
            );
            proposedDue = new Date(input.now.getTime() + targetDays * DAY_MS).toISOString();
          }
        }
        const proposedPriority = Math.min(10, t.priority + 1);
        return {
          taskId: t.id,
          title: t.title,
          dueAt: currentDue,
          proposedDueAt: proposedDue,
          priority: t.priority,
          proposedPriority,
        };
      })
      .filter((u) => u.proposedDueAt !== u.dueAt || u.proposedPriority !== u.priority)
      .slice(0, 3);

    if (!updates.length) continue;
    if (areaKey !== "overall") specificFound = true;

    const areaLabel = areaKey.startsWith("game:")
      ? gameLabel(areaKey.slice(5), null)
      : areaKey.startsWith("project:")
        ? areaKey.slice(8)
        : "your quests";
    const fasterPct = Math.round((1 - pace.ratio) * 100);
    const speedup = round1(1 / pace.ratio);
    const summary = `${areaLabel}: finished ${pace.samples} quests in ${pace.actualMin} min vs ${pace.estimatedMin} min estimated (${fasterPct}% faster, ${speedup}× pace).`;
    const subjectKey = `acceleration:${areaKey}`;

    out.push({
      signal: "acceleration",
      subjectKey,
      title: `Ahead of pace in ${areaLabel}`,
      reason: `${summary} Pull your next targets forward?`,
      evidence: {
        summary,
        windowDays: 14,
        subjectKey,
        metrics: [
          { label: "Actual time", value: `${pace.actualMin} min` },
          { label: "Estimated", value: `${pace.estimatedMin} min` },
          { label: "Measured pace", value: `${speedup}× (${fasterPct}% faster)` },
          { label: "Completed", value: `${pace.samples} quests` },
        ],
      },
      action: {
        op: "pull_goals",
        areaLabel,
        tasks: updates,
      },
    });
  }
  return out;
}

function isLateNight(start: Date, end: Date, tz: string): boolean {
  const s = wallClock(start, tz);
  const e = wallClock(end, tz);
  const sMin = s.hour * 60 + s.minute;
  const eMin = e.hour * 60 + e.minute;
  return sMin >= 23 * 60 || sMin < 5 * 60 || eMin >= 23 * 60 + 30 || eMin < 5 * 60;
}

/** Computes gentler Planner Tuning values for Fatigue, keeping only fields that actually soften. */
export function computeFatigueTuning(settings: PlanSettings): {
  before: Partial<PlanSettings>;
  after: Partial<PlanSettings>;
} {
  const targets: Partial<PlanSettings> = {
    mode: "spread",
    maxPerDayMin:
      settings.maxPerDayMin === null
        ? 240
        : settings.maxPerDayMin > 270
          ? Math.max(120, Math.min(270, Math.floor((settings.maxPerDayMin * 0.75) / 30) * 30))
          : settings.maxPerDayMin,
    capPerGameMin:
      settings.capPerGameMin === null
        ? 120
        : settings.capPerGameMin > 120
          ? Math.max(60, Math.min(120, Math.floor((settings.capPerGameMin * 0.75) / 30) * 30))
          : settings.capPerGameMin,
    breakAfterMin: Math.max(settings.minBlockMin, Math.min(settings.breakAfterMin, 60)),
    breakMin: Math.min(240, Math.max(settings.breakMin, 30)),
  };

  const before: Partial<PlanSettings> = {};
  const after: Partial<PlanSettings> = {};
  for (const key of Object.keys(targets) as (keyof PlanSettings)[]) {
    if (targets[key] !== undefined && targets[key] !== settings[key]) {
      (before as Record<string, unknown>)[key] = settings[key];
      (after as Record<string, unknown>)[key] = targets[key];
    }
  }
  return { before, after };
}

/**
 * Fatigue: shorter sessions (>= 30% shorter than prior 14 days), more skips (>= 3 skips and >= 30%),
 * or late-night play (23:00-05:00 local). Triggers on >= 2 indicators or extreme skips (>= 4 skips, >= 50%).
 */
export function detectFatigue(input: EvolutionInput): EvolutionSignal[] {
  const { now, timezone, settings, sessions, blocks } = input;
  const recentFrom = now.getTime() - 7 * DAY_MS;
  const priorFrom = now.getTime() - 21 * DAY_MS;

  const recentSessDurs = sessions
    .filter((s) => s.startedAt.getTime() >= recentFrom && s.startedAt.getTime() <= now.getTime())
    .map((s) => sessionDurationMin(s, now))
    .filter((d) => d > 0);
  const priorSessDurs = sessions
    .filter((s) => s.startedAt.getTime() >= priorFrom && s.startedAt.getTime() < recentFrom)
    .map((s) => sessionDurationMin(s, now))
    .filter((d) => d > 0);

  // Fall back to completed blocks if PlaySessions are sparse.
  const recentDurs =
    recentSessDurs.length >= 3
      ? recentSessDurs
      : blocks
          .filter(
            (b) =>
              b.status === "DONE" &&
              b.startsAt.getTime() >= recentFrom &&
              b.startsAt.getTime() <= now.getTime(),
          )
          .map(blockDurationMin)
          .filter((d) => d > 0);
  const priorDurs =
    priorSessDurs.length >= 3
      ? priorSessDurs
      : blocks
          .filter(
            (b) =>
              b.status === "DONE" &&
              b.startsAt.getTime() >= priorFrom &&
              b.startsAt.getTime() < recentFrom,
          )
          .map(blockDurationMin)
          .filter((d) => d > 0);

  const recentAvg = recentDurs.length >= 3 ? avg(recentDurs) : null;
  const priorAvg = priorDurs.length >= 3 ? avg(priorDurs) : null;
  const shorterSessions =
    recentAvg !== null &&
    priorAvg !== null &&
    recentAvg <= priorAvg * 0.7 &&
    priorAvg - recentAvg >= 15;

  const recentTaskBlocks = blocks.filter(
    (b) =>
      b.taskId != null &&
      (b.status === "DONE" || b.status === "SKIPPED") &&
      b.startsAt.getTime() >= recentFrom &&
      b.startsAt.getTime() <= now.getTime(),
  );
  const skippedCount = recentTaskBlocks.filter((b) => b.status === "SKIPPED").length;
  const skipRate = recentTaskBlocks.length ? skippedCount / recentTaskBlocks.length : 0;
  const moreSkips = skippedCount >= 3 && skipRate >= 0.3;

  const recentActivity = sessions
    .filter(
      (s) =>
        s.startedAt.getTime() >= recentFrom &&
        s.startedAt.getTime() <= now.getTime() &&
        sessionDurationMin(s, now) > 0,
    )
    .map((s) => ({ start: s.startedAt, end: s.endedAt ?? now }));
  const activityForNight =
    recentActivity.length >= 2
      ? recentActivity
      : blocks
          .filter(
            (b) =>
              b.status === "DONE" &&
              b.startsAt.getTime() >= recentFrom &&
              b.startsAt.getTime() <= now.getTime(),
          )
          .map((b) => ({ start: b.startsAt, end: b.endsAt }));
  const lateCount = activityForNight.filter((a) => isLateNight(a.start, a.end, timezone)).length;
  const lateNight =
    lateCount >= 3 ||
    (lateCount >= 2 && activityForNight.length > 0 && lateCount / activityForNight.length >= 0.4);

  const indicators = [shorterSessions, moreSkips, lateNight].filter(Boolean).length;
  const extremeSkips = skippedCount >= 4 && skipRate >= 0.5;
  if (indicators < 2 && !extremeSkips) return [];

  const { before, after } = computeFatigueTuning(settings);
  if (Object.keys(after).length === 0) return [];

  const parts: string[] = [];
  const metrics: { label: string; value: string }[] = [];
  if (shorterSessions && recentAvg !== null && priorAvg !== null) {
    const dropPct = Math.round((1 - recentAvg / priorAvg) * 100);
    parts.push(
      `sessions shortened to ${Math.round(recentAvg)} min (vs ${Math.round(priorAvg)} min before, -${dropPct}%)`,
    );
    metrics.push({
      label: "Avg session",
      value: `${Math.round(recentAvg)} min (was ${Math.round(priorAvg)} min)`,
    });
  }
  if (moreSkips || extremeSkips) {
    const pct = Math.round(skipRate * 100);
    parts.push(`${skippedCount} of ${recentTaskBlocks.length} blocks skipped (${pct}%)`);
    metrics.push({
      label: "Skipped blocks",
      value: `${skippedCount} / ${recentTaskBlocks.length} (${pct}%)`,
    });
  }
  if (lateNight) {
    parts.push(`${lateCount} late-night sessions after 23:00`);
    metrics.push({ label: "Late sessions", value: `${lateCount} in 7 days` });
  }

  const subjectKey = "fatigue:planner";
  const summary = `Fatigue signs in the last 7 days: ${parts.join(", ")}.`;

  return [
    {
      signal: "fatigue",
      subjectKey,
      title: "Fatigue signals in your week",
      reason: `${summary} Soften daily limits, shorten blocks between breaks and switch to spread variety?`,
      evidence: {
        summary,
        windowDays: 7,
        subjectKey,
        metrics,
      },
      action: {
        op: "tune_planner",
        before,
        after,
      },
    },
  ];
}

/**
 * Drift: >= 120 min and >= 2 sessions in 7 days (>= 35% of play time) going to an activity with
 * no open tasks or planned/done blocks while other open quests wait.
 */
export function detectDrift(input: EvolutionInput): EvolutionSignal[] {
  const { now, sessions, blocks, openTasks, hiddenGames = [] } = input;
  if (!openTasks.length) return [];

  const from = now.getTime() - 7 * DAY_MS;
  const hidden = new Set(hiddenGames);
  const trackedGames = new Set(openTasks.map((t) => t.gameKey).filter((g): g is string => !!g));
  const trackedProjects = new Set(openTasks.map((t) => t.project).filter((p): p is string => !!p));
  for (const b of blocks) {
    if (b.startsAt.getTime() < from || !b.task) continue;
    if (b.task.gameKey) trackedGames.add(b.task.gameKey);
    if (b.task.project) trackedProjects.add(b.task.project);
  }

  let totalMin = 0;
  const buckets = new Map<
    string,
    {
      gameKey: string | null;
      project: string | null;
      label: string;
      minutes: number;
      count: number;
    }
  >();

  for (const s of sessions) {
    const t = s.startedAt.getTime();
    if (t < from || t > now.getTime()) continue;
    const min = sessionDurationMin(s, now);
    if (min <= 0) continue;
    totalMin += min;

    if (s.gameKey && hidden.has(s.gameKey)) continue;
    const isTracked =
      (s.gameKey && trackedGames.has(s.gameKey)) || (s.project && trackedProjects.has(s.project));
    if (isTracked) continue;

    const key = s.gameKey ? `game:${s.gameKey}` : s.project ? `project:${s.project}` : "untracked";
    const label = s.gameKey || s.project ? gameLabel(s.gameKey, s.project) : "Untracked play";
    const cur = buckets.get(key) ?? {
      gameKey: s.gameKey,
      project: s.project,
      label,
      minutes: 0,
      count: 0,
    };
    cur.minutes += min;
    cur.count += 1;
    buckets.set(key, cur);
  }

  if (totalMin <= 0) return [];

  const sorted = [...buckets.entries()].sort(([, a], [, b]) => b.minutes - a.minutes);
  const out: EvolutionSignal[] = [];

  for (const [key, b] of sorted) {
    const share = b.minutes / totalMin;
    if (b.count < 2 || b.minutes < 120 || share < 0.35) continue;
    const sharePct = Math.round(share * 100);
    const hours = round1(b.minutes / 60);
    const summary = `${b.minutes} min (${hours} h) across ${b.count} sessions on ${b.label} (${sharePct}% of recent play time) with no open quest for it, while ${openTasks.length} tracked quests wait.`;
    const subjectKey = `drift:${key}`;

    out.push({
      signal: "drift",
      subjectKey,
      title: `Time going to ${b.label}`,
      reason: `${summary} Did your goals change?`,
      evidence: {
        summary,
        windowDays: 7,
        subjectKey,
        metrics: [
          { label: "Activity", value: b.label },
          { label: "Time logged", value: `${b.minutes} min · ${b.count} sessions` },
          { label: "Share of play", value: `${sharePct}%` },
          { label: "Open tracked quests", value: String(openTasks.length) },
        ],
      },
      action: {
        op: "drift_question",
        activityLabel: b.label,
        gameKey: b.gameKey,
        project: b.project,
        suggestedTask: {
          title:
            b.gameKey || b.project ? `Next goal in ${b.label}` : "Track current play session goal",
          detail: `${summary} Added from Drift signal.`,
          gameKey: b.gameKey,
          project: b.project,
          estimateMin: 60,
          priority: 2,
        },
      },
    });
    break;
  }

  return out;
}

/** Runs all four evolution-signal detectors in order and returns proposals with cited evidence. */
export function detectEvolutionSignals(input: EvolutionInput): EvolutionSignal[] {
  return [
    ...detectPlateau(input),
    ...detectAcceleration(input),
    ...detectFatigue(input),
    ...detectDrift(input),
  ];
}
