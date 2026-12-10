/**
 * Quota governor (docs/PLAN.md, "Quota governor" and "Working within your Pro plan").
 * Pure functions: the runner and the web budget widget feed them the latest usage reading and the ledger.
 */
import {
  MODELS,
  ROUTES,
  WEEK_SHARE_PCT,
  shareOf,
  type Effort,
  type JobRoute,
  type Route,
} from "./routing";

export type Mode = "normal" | "lean" | "paused";

export const HOUR_MS = 3_600_000;
export const WEEK_MS = 7 * 24 * HOUR_MS;
export const FIVE_HOURS_MS = 5 * HOUR_MS;
/** Older than this, a reading no longer counts for jobs that need one. */
export const STALE_MS = 6 * HOUR_MS;
/** Lean beyond this many points ahead of pace, paused beyond the second. */
export const LEAN_AHEAD = 5;
export const PAUSE_AHEAD = 15;
/** Claude paused at this share of the week, whatever the pace. */
export const PAUSE_WEEK_PCT = 85;
/** No job starts above this share of the 5-hour window; answers on demand take their lean route. */
export const FIVE_HOUR_CEILING = 80;
/** A job estimated above this share of the week waits for the owner's OK. */
export const ASK_ABOVE_PCT = 3;
/** Heavy jobs start between these local hours, so the window they open has reset by morning. */
export const NIGHT_START_HOUR = 3;
export const NIGHT_END_HOUR = 7;
/** A wait with no known end is looked at again after this long. */
export const RECHECK_MS = 15 * 60_000;

/**
 * The governor's limits (4.3). The plan's values are the loosest allowed: on /settings the owner can
 * make each one stricter, never looser (settings.ts, USAGE_BOUNDS).
 */
export interface UsageLimits {
  /** Share of the week scheduled jobs may use (nightly plan, reviews, debriefs, pack checks). */
  scheduledPct: number;
  /** Share of the week answers on demand may use. */
  interactivePct: number;
  /** Lean beyond this many points ahead of pace. */
  leanAhead: number;
  /** Claude paused beyond this many points ahead of pace. */
  pauseAhead: number;
  /** Claude paused at this share of the week, whatever the pace. */
  pauseWeekPct: number;
  /** No job starts above this share of the 5-hour window. */
  fiveHourCeiling: number;
  /** A job estimated above this share of the week waits for the owner's OK. */
  askAbovePct: number;
}

export const PLAN_LIMITS: UsageLimits = {
  scheduledPct: WEEK_SHARE_PCT.scheduled,
  interactivePct: WEEK_SHARE_PCT.interactive,
  leanAhead: LEAN_AHEAD,
  pauseAhead: PAUSE_AHEAD,
  pauseWeekPct: PAUSE_WEEK_PCT,
  fiveHourCeiling: FIVE_HOUR_CEILING,
  askAbovePct: ASK_ABOVE_PCT,
};

/** The limit on one budget share. */
export const shareLimit = (l: UsageLimits, share: keyof typeof WEEK_SHARE_PCT) =>
  share === "interactive" ? l.interactivePct : l.scheduledPct;

/** Share of the week a run cost: the rise between the readings around it. */
export const runDelta = (r: { weekPctBefore: number | null; weekPctAfter: number | null }) =>
  r.weekPctBefore === null || r.weekPctAfter === null
    ? null
    : Math.max(0, r.weekPctAfter - r.weekPctBefore);

/** Share of the week Questline's runs used, per budget share. Runs of unknown jobs do not count. */
export function spentShares(
  runs: { job: string; weekPctBefore: number | null; weekPctAfter: number | null }[],
): { interactive: number; scheduled: number } {
  const spent = { interactive: 0, scheduled: 0 };
  for (const r of runs) {
    const route = ROUTES[r.job];
    const d = runDelta(r);
    if (route && d !== null) spent[shareOf(route.class)] += d;
  }
  return spent;
}

export interface UsageSnapshot {
  fiveHourPct: number;
  fiveHourResetsAt: Date;
  weekPct: number;
  weekResetsAt: Date;
  readAt: Date;
}

export interface Pace {
  mode: Mode;
  /** null when there is no reading at all. */
  weekPct: number | null;
  fiveHourPct: number | null;
  weekResetsAt: Date | null;
  fiveHourResetsAt: Date | null;
  /** Share of the week that has passed, 0 to 100. */
  passedPct: number | null;
  /** Points of the week used ahead of pace (negative when behind). */
  ahead: number | null;
  /** No reading, or the last one is older than STALE_MS. */
  stale: boolean;
  readAt: Date | null;
  reason: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Where the week stands. A window that has reset since the reading counts as empty: the next weekly
 * reset is a whole week later, and the 5-hour window restarts with the next request.
 */
export function pace(
  reading: UsageSnapshot | null,
  now: Date,
  limits: UsageLimits = PLAN_LIMITS,
): Pace {
  if (!reading) {
    return {
      mode: "normal",
      weekPct: null,
      fiveHourPct: null,
      weekResetsAt: null,
      fiveHourResetsAt: null,
      passedPct: null,
      ahead: null,
      stale: true,
      readAt: null,
      reason: "no usage reading yet",
    };
  }
  let weekPct = reading.weekPct;
  let weekResetsAt = reading.weekResetsAt.getTime();
  while (weekResetsAt <= now.getTime()) {
    weekResetsAt += WEEK_MS;
    weekPct = 0;
  }
  const fiveHourReset = reading.fiveHourResetsAt.getTime() > now.getTime();
  const fiveHourPct = fiveHourReset ? reading.fiveHourPct : 0;

  const passedPct = Math.min(
    100,
    Math.max(0, (1 - (weekResetsAt - now.getTime()) / WEEK_MS) * 100),
  );
  const ahead = weekPct - passedPct;
  const stale = now.getTime() - reading.readAt.getTime() > STALE_MS;

  let mode: Mode = "normal";
  let reason = `${round1(Math.abs(ahead))} points ${ahead > 0 ? "ahead of" : "behind"} pace`;
  if (weekPct >= limits.pauseWeekPct) {
    mode = "paused";
    reason = `${round1(weekPct)}% of the week used`;
  } else if (ahead > limits.pauseAhead) mode = "paused";
  else if (ahead > limits.leanAhead) mode = "lean";

  return {
    mode,
    weekPct,
    fiveHourPct,
    weekResetsAt: new Date(weekResetsAt),
    fiveHourResetsAt: fiveHourReset ? reading.fiveHourResetsAt : null,
    passedPct,
    ahead,
    stale,
    readAt: reading.readAt,
    reason,
  };
}

export type Decision =
  | {
      action: "run";
      route: Extract<Route, { provider: "claude" | "gemini" }>;
      mode: Mode;
      note: string;
    }
  /** No AI for this run: the job's rules-only fallback. */
  | { action: "rules"; mode: Mode; note: string }
  /** Stay queued. `until` null means look again after RECHECK_MS. */
  | { action: "wait"; until: Date | null; mode: Mode; note: string }
  /** Needs the owner's OK before it runs. */
  | { action: "ask"; mode: Mode; note: string };

export interface DecideInput {
  route: JobRoute;
  pace: Pace;
  now: Date;
  /** The owner already approved this run. */
  approved: boolean;
  /** Share of this week Questline's runs used so far, per budget share. */
  spentPct: { interactive: number; scheduled: number };
  /** Measured share of the week one run of this job costs, or null until there are measurements. */
  estimatePct: number | null;
  /** agy is set up on this runner and not paused. Without it, Gemini routes fall back to rules. */
  geminiAvailable: boolean;
  /**
   * The owner's choice (0.9.1): when Gemini is available, every job runs on it first, to keep Claude
   * usage for the owner. Claude then serves only when Gemini is paused, through the table above.
   */
  preferGemini?: boolean;
  /** The owner turned this job off in settings (4.2): the run is skipped, as rules only. */
  jobOff?: boolean;
  /**
   * The owner turned Claude off in settings (4.2): its routes go to Gemini when Gemini is available,
   * otherwise to rules. Turning Gemini off is `geminiAvailable: false`.
   */
  claudeOff?: boolean;
  /**
   * A translation lane (5.5) pins its runs to one provider: they never move to the other. A Gemini lane
   * runs on Gemini or waits; a Claude lane takes the Claude path with every rule below (shares, lean
   * and paused modes, the 5-hour ceiling) and waits where another run would go to Gemini or rules.
   */
  pin?: "claude" | "gemini";
  /** The owner's limits from /settings (4.3); the plan's when unset. Pass the same to `pace`. */
  limits?: UsageLimits;
}

/** Gemini effort for a job: the effort of its normal route. */
const effortOf = (job: JobRoute): Effort =>
  job.normal.provider === "claude" || job.normal.provider === "gemini"
    ? job.normal.effort
    : "medium";

/** The next start of the night window, or null when `now` is inside it. Local time of the process. */
export function nextNight(now: Date): Date | null {
  const h = now.getHours();
  if (h >= NIGHT_START_HOUR && h < NIGHT_END_HOUR) return null;
  const start = new Date(now);
  start.setHours(NIGHT_START_HOUR, 0, 0, 0);
  if (start <= now) start.setDate(start.getDate() + 1);
  return start;
}

/** What to do with one queued run right now. */
export function decide(input: DecideInput): Decision {
  const { route: job, pace: p, now } = input;
  const limits = input.limits ?? PLAN_LIMITS;
  let mode = p.mode;
  const notes: string[] = [`${mode}: ${p.reason}`];

  if (input.jobOff) return { action: "rules", mode, note: "turned off in settings" };
  if (input.pin === "gemini" && !input.geminiAvailable) {
    return { action: "wait", until: null, mode, note: "Gemini lane: Gemini is not available now" };
  }
  if (input.pin === "claude" && input.claudeOff) {
    return { action: "wait", until: null, mode, note: "Claude lane: Claude is off in settings" };
  }
  if (input.claudeOff && !input.geminiAvailable) {
    return { action: "rules", mode, note: "Claude is off in settings and Gemini is not available" };
  }

  // Gemini first: it runs on the Google plan, so Claude's windows and shares do not apply.
  const geminiFirst =
    input.pin === "gemini" ||
    (input.pin !== "claude" && (input.preferGemini || input.claudeOff) && input.geminiAvailable);
  if (geminiFirst) {
    const why =
      input.pin === "gemini"
        ? "Gemini lane"
        : input.preferGemini
          ? "Gemini first, to keep Claude usage"
          : "Claude is off in settings: Gemini";
    if (!input.approved && job.alwaysAsk) {
      return { action: "ask", mode, note: `${why}; this job always asks first` };
    }
    if (job.class === "heavy") {
      const night = nextNight(now);
      if (night)
        return { action: "wait", until: night, mode, note: `${why}; heavy jobs run at night` };
    }
    return { action: "run", route: { provider: "gemini", effort: effortOf(job) }, mode, note: why };
  }

  const share = shareOf(job.class);
  const shareMax = shareLimit(limits, share);
  if (input.spentPct[share] >= shareMax) {
    mode = "paused";
    notes.push(
      shareMax === 0
        ? `the ${share} share of the week is set to 0%`
        : `Questline used its ${shareMax}% ${share} share of the week`,
    );
  }

  let route = job[mode];
  const fiveHourHigh = p.fiveHourPct !== null && p.fiveHourPct > limits.fiveHourCeiling;
  if (fiveHourHigh && route.provider === "claude") {
    // A full window refuses every request, so a lighter model does not help.
    if (job.class === "interactive" && p.fiveHourPct! < 100) {
      if (mode === "normal") route = job.lean;
      notes.push(`5-hour window at ${round1(p.fiveHourPct!)}%: lean route`);
    } else {
      return {
        action: "wait",
        until: p.fiveHourResetsAt,
        mode,
        note: [...notes, `5-hour window at ${round1(p.fiveHourPct!)}%: waits for its reset`].join(
          "; ",
        ),
      };
    }
  }

  const note = (extra?: string) => (extra ? [...notes, extra] : notes).join("; ");

  if (route.provider === "wait") {
    return {
      action: "wait",
      until: null,
      mode,
      note: note("waits for headroom or the weekly reset"),
    };
  }
  // A Claude lane never hands its run to Gemini or to rules: it waits for Claude instead.
  if (input.pin === "claude" && route.provider !== "claude") {
    return { action: "wait", until: null, mode, note: note("Claude lane: waits for Claude") };
  }
  if (route.provider === "rules") return { action: "rules", mode, note: note("rules only") };
  if (route.provider === "gemini") {
    if (!input.geminiAvailable)
      return { action: "rules", mode, note: note("Gemini is not set up: rules only") };
    return { action: "run", route, mode, note: note() };
  }

  // Claude. A light Haiku run refreshes the reading by itself, so only heavier jobs need a fresh one.
  if (p.stale && route.model !== MODELS.haiku) {
    return {
      action: "wait",
      until: null,
      mode,
      note: note(
        p.readAt
          ? "the last usage reading is more than 6 hours old: open Claude Code once, or run a light job"
          : "no usage reading yet: set up the status line, or run a light job",
      ),
    };
  }

  if (!input.approved) {
    const unmeasuredOpus = route.model === MODELS.opus && input.estimatePct === null;
    const costly = input.estimatePct !== null && input.estimatePct > limits.askAbovePct;
    if (job.alwaysAsk || unmeasuredOpus || costly) {
      const why = job.alwaysAsk
        ? "this job always asks first"
        : unmeasuredOpus
          ? "Opus jobs ask until there are measurements"
          : `estimated at ${round1(input.estimatePct!)}% of the week`;
      return { action: "ask", mode, note: note(`${route.model} at ${route.effort}: ${why}`) };
    }
  }

  if (job.class === "heavy") {
    const night = nextNight(now);
    if (night) return { action: "wait", until: night, mode, note: note("heavy jobs run at night") };
  }

  return { action: "run", route, mode, note: note() };
}
