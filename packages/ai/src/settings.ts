/**
 * AI management (4.2): the owner's choices over the routing table, and what the runner last saw of each
 * provider. Pure: the settings page, the API and the runner read and check them here. Both live on the
 * account (`Account.ai` and `Account.aiStatus`), so they are scoped like every other row.
 *
 * A job's setting changes its normal route only. Lean and paused modes keep the plan's table, capped at
 * the chosen model and effort, so a lighter choice is never made heavier by the governor.
 */
import { PLAN_LIMITS, type UsageLimits } from "./governor";
import { MODELS, ROUTES, type Effort, type JobRoute, type Route } from "./routing";

export const PROVIDERS = ["claude", "gemini"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Models a job may pin. Fable is never one: on Pro its requests can bill usage credits. */
export const MODEL_KEYS = ["haiku", "sonnet", "opus"] as const;
export type ModelKey = (typeof MODEL_KEYS)[number];
/** Questline effort 1 to 4. `max` is never used. */
export const EFFORTS = ["low", "medium", "high", "xhigh"] as const satisfies readonly Effort[];

/** Names and one line for each routing-table job, for the settings page. */
export const JOB_INFO: Record<string, { label: string; about: string }> = {
  ping: {
    label: "Connection test",
    about: "Reads your profile once, to check the AI can reach Questline.",
  },
  quick_add: { label: "Quick add", about: "Turns your words into a task, a rule and an estimate." },
  ask: { label: "Quick answer", about: "Short in-game answers (/ql ask)." },
  ai_comment: { label: "@ai comments", about: "Answers an @ai comment on a task." },
  coach_chat: { label: "Coach chat", about: "Talks a game through with you." },
  nightly_plan: {
    label: "Nightly goals",
    about: "After the 03:00 re-plan, gives today's blocks a goal and a check-in question.",
  },
  session_debrief: { label: "Session debrief", about: "Sums up a play session." },
  research: { label: "Research", about: "Patch notes, guides and metas." },
  weekly_review: { label: "Weekly review", about: "The week's strategy." },
  master_walkthrough: {
    label: "Master walkthrough",
    about: "A route for a new goal; always asks first.",
  },
  pack_maintenance: { label: "Pack upkeep", about: "Keeps the knowledge packs up to date." },
  translate: {
    label: "Quest translation",
    about:
      "Translates the quest book and walkthrough notes, a batch at a time, while RUNNER_TRANSLATE is set.",
  },
  walkthrough: {
    label: "Walkthrough notes",
    about:
      "Adds checked tips to the default walkthrough, a few steps at a time, while RUNNER_WALKTHROUGH is on.",
  },
  builds: {
    label: "Builds library",
    about:
      "Drafts farms, processing, auto-crafting, storage and power builds, a chapter at a time, while RUNNER_BUILDS is on. You review each one on /atmons/builds.",
  },
  tailor: {
    label: "Tailored walkthrough",
    about:
      "Skips, moves, adds and notes steps of your walkthrough from your progress and what you hold, when your game moved (at most every 2 hours), while RUNNER_TAILOR is on. Applied at once; undo any change under For you on /atmons/walkthrough.",
  },
  structure: {
    label: "3D models of builds",
    about:
      "Draws a 3D model for a library build that has none, or only its machines in a row, one build at a time, while RUNNER_STRUCTURE is on. Only the pack's blocks, at most 32 a side. You review each one on the build's page.",
  },
};

/**
 * Jobs the runner can run today (its `JOBS`; a runner test keeps the two in step). The settings page
 * shows these; the others appear as their tasks build them.
 */
export const BUILT_JOBS = [
  "ping",
  "nightly_plan",
  "ask",
  "translate",
  "walkthrough",
  "builds",
  "tailor",
  "structure",
] as const;

export interface JobSetting {
  /** Off: the job never runs; a queued run is skipped. */
  off: boolean;
  /** A Claude model in place of the table's, or null for the table's. Claude jobs only. */
  model: ModelKey | null;
  /** An effort in place of the table's, or null for the table's. */
  effort: Effort | null;
}

export interface AiSettings {
  /** A provider turned off is never used: its jobs go to the other one, or to rules. */
  providers: Record<Provider, boolean>;
  /** Only jobs that differ from the table are kept. */
  jobs: Record<string, JobSetting>;
  /** The governor's budget shares and limits (4.3): the plan's, or stricter. */
  usage: UsageLimits;
  /** Jobs that always ask first (4.3), on top of those the plan's table marks. */
  askFirst: string[];
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  providers: { claude: true, gemini: true },
  jobs: {},
  usage: { ...PLAN_LIMITS },
  askFirst: [],
};
export const DEFAULT_JOB: JobSetting = { off: false, model: null, effort: null };

export class AiSettingsError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Checks one job's setting; throws AiSettingsError with a reason the page can show. */
export function checkJobSetting(job: string, s: JobSetting): JobSetting {
  const route = ROUTES[job];
  if (!route) throw new AiSettingsError(`Unknown job "${job}".`);
  if (typeof s.off !== "boolean") throw new AiSettingsError("On or off is true or false.");
  if (s.model !== null && !MODEL_KEYS.includes(s.model))
    throw new AiSettingsError("The model is Haiku, Sonnet or Opus.");
  if (s.model !== null && route.normal.provider !== "claude")
    throw new AiSettingsError("This job runs on Gemini: only its effort can change.");
  if (s.effort !== null && !EFFORTS.includes(s.effort))
    throw new AiSettingsError("The effort is low, medium, high or xhigh.");
  if (s.effort !== null && route.normal.provider !== "claude" && route.normal.provider !== "gemini")
    throw new AiSettingsError("This job uses no AI.");
  return { off: s.off, model: s.model, effort: s.effort };
}

const isDefault = (s: JobSetting) => !s.off && s.model === null && s.effort === null;

// ---------- budget, limits and approvals (4.3) ----------

export type UsageKey = keyof UsageLimits;
export const USAGE_KEYS = Object.keys(PLAN_LIMITS) as UsageKey[];

/**
 * What each limit may be set to. The upper end is the plan's value: a limit can be made stricter on
 * /settings, never looser, so Questline's AI never takes more of the week than the plan gives it.
 */
export const USAGE_BOUNDS: Record<UsageKey, { min: number; max: number }> = {
  scheduledPct: { min: 0, max: PLAN_LIMITS.scheduledPct },
  interactivePct: { min: 0, max: PLAN_LIMITS.interactivePct },
  leanAhead: { min: 0, max: PLAN_LIMITS.leanAhead },
  pauseAhead: { min: 0, max: PLAN_LIMITS.pauseAhead },
  pauseWeekPct: { min: 0, max: PLAN_LIMITS.pauseWeekPct },
  fiveHourCeiling: { min: 0, max: PLAN_LIMITS.fiveHourCeiling },
  askAbovePct: { min: 0, max: PLAN_LIMITS.askAbovePct },
};

/** Limits are kept to one decimal. */
const round1 = (n: number) => Math.round(n * 10) / 10;

function checkLimit(key: UsageKey, v: unknown): number {
  const b = USAGE_BOUNDS[key];
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new AiSettingsError("A limit is a number.");
  const n = round1(v);
  if (n < b.min || n > b.max)
    throw new AiSettingsError(
      `This limit goes from ${b.min} to ${b.max}: the plan's value is the most it can be.`,
    );
  return n;
}

/** Checks limits as a whole; throws AiSettingsError. */
export function checkUsage(u: UsageLimits): UsageLimits {
  const out = {} as UsageLimits;
  for (const k of USAGE_KEYS) out[k] = checkLimit(k, u[k]);
  if (out.leanAhead > out.pauseAhead)
    throw new AiSettingsError("Lean starts at or before the pause, not after it.");
  return out;
}

const isAskJob = (job: unknown): job is string =>
  typeof job === "string" && Object.prototype.hasOwnProperty.call(ROUTES, job);

/** Stored settings over the defaults. A bad field keeps its default; a bad job setting is dropped. */
export function readAiSettings(raw: unknown): AiSettings {
  const out: AiSettings = {
    providers: { ...DEFAULT_AI_SETTINGS.providers },
    jobs: {},
    usage: { ...PLAN_LIMITS },
    askFirst: [],
  };
  if (!isObject(raw)) return out;
  if (isObject(raw.usage)) {
    for (const k of USAGE_KEYS) {
      try {
        out.usage[k] = checkLimit(k, raw.usage[k]);
      } catch {
        // Keep the plan's value for this limit.
      }
    }
    if (out.usage.leanAhead > out.usage.pauseAhead) out.usage.leanAhead = out.usage.pauseAhead;
  }
  if (Array.isArray(raw.askFirst)) out.askFirst = [...new Set(raw.askFirst.filter(isAskJob))];
  if (isObject(raw.providers)) {
    for (const p of PROVIDERS)
      if (typeof raw.providers[p] === "boolean") out.providers[p] = raw.providers[p] as boolean;
  }
  if (isObject(raw.jobs)) {
    for (const [job, v] of Object.entries(raw.jobs)) {
      if (!isObject(v)) continue;
      try {
        const s = checkJobSetting(job, { ...DEFAULT_JOB, ...v } as JobSetting);
        if (!isDefault(s)) out.jobs[job] = s;
      } catch {
        // Keep the table for this job.
      }
    }
  }
  return out;
}

/** A change from the page: the providers it names, and the jobs it names (null: back to the table). */
export interface AiSettingsChange {
  providers?: Partial<Record<Provider, boolean>>;
  jobs?: Partial<Record<string, Partial<JobSetting> | null>>;
  /** The limits it names; null puts every limit back to the plan's. */
  usage?: Partial<UsageLimits> | null;
  /** Whether each job it names always asks first. */
  askFirst?: Partial<Record<string, boolean>>;
}

/** Applies a change to the settings; throws AiSettingsError. */
export function changeAiSettings(cur: AiSettings, change: AiSettingsChange): AiSettings {
  const out: AiSettings = {
    providers: { ...cur.providers },
    jobs: { ...cur.jobs },
    usage: { ...cur.usage },
    askFirst: [...cur.askFirst],
  };
  if (change.usage === null) out.usage = { ...PLAN_LIMITS };
  else if (change.usage) {
    for (const [k, v] of Object.entries(change.usage)) {
      if (v === undefined) continue;
      if (!(USAGE_KEYS as string[]).includes(k)) throw new AiSettingsError(`Unknown limit "${k}".`);
      out.usage[k as UsageKey] = v as number;
    }
    out.usage = checkUsage(out.usage);
  }
  for (const [job, v] of Object.entries(change.askFirst ?? {})) {
    if (v === undefined) continue;
    if (!isAskJob(job)) throw new AiSettingsError(`Unknown job "${job}".`);
    if (typeof v !== "boolean") throw new AiSettingsError("Asking first is on or off.");
    out.askFirst = out.askFirst.filter((j) => j !== job);
    if (v) out.askFirst.push(job);
  }
  for (const p of PROVIDERS) {
    const v = change.providers?.[p];
    if (v === undefined) continue;
    if (typeof v !== "boolean") throw new AiSettingsError("A provider is on or off.");
    out.providers[p] = v;
  }
  for (const [job, v] of Object.entries(change.jobs ?? {})) {
    if (v === undefined) continue;
    if (!ROUTES[job]) throw new AiSettingsError(`Unknown job "${job}".`);
    const s =
      v === null ? DEFAULT_JOB : checkJobSetting(job, { ...DEFAULT_JOB, ...cur.jobs[job], ...v });
    if (isDefault(s)) delete out.jobs[job];
    else out.jobs[job] = s;
  }
  return out;
}

const MODEL_RANK: Record<string, number> = {
  [MODELS.haiku]: 0,
  [MODELS.sonnet]: 1,
  [MODELS.opus]: 2,
};
const effortRank = (e: Effort) => EFFORTS.indexOf(e);
const lighterEffort = (a: Effort, b: Effort) => (effortRank(a) <= effortRank(b) ? a : b);

/** Caps a lean or paused route at the chosen normal route, so the governor never makes a job heavier. */
function cap(route: Route, normal: Route): Route {
  if (route.provider === "claude" && normal.provider === "claude") {
    const model =
      MODEL_RANK[route.model]! <= MODEL_RANK[normal.model]! ? route.model : normal.model;
    return { ...route, model, effort: lighterEffort(route.effort, normal.effort) };
  }
  if (
    route.provider === "gemini" &&
    (normal.provider === "gemini" || normal.provider === "claude")
  ) {
    return { ...route, effort: lighterEffort(route.effort, normal.effort) };
  }
  return route;
}

/** A job's routes with the owner's model and effort in place of the table's. */
export function applyJobSetting(job: JobRoute, s: JobSetting | undefined): JobRoute {
  if (!s || (s.model === null && s.effort === null)) return job;
  const n = job.normal;
  let normal: Route = n;
  if (n.provider === "claude") {
    normal = {
      provider: "claude",
      model: s.model ? MODELS[s.model] : n.model,
      effort: s.effort ?? n.effort,
    };
  } else if (n.provider === "gemini") {
    normal = { provider: "gemini", effort: s.effort ?? n.effort };
  }
  return { ...job, normal, lean: cap(job.lean, normal), paused: cap(job.paused, normal) };
}

/**
 * The route the runner takes for a job: the table with the owner's model and effort (4.2), asking
 * first when the table or the owner says so (4.3).
 */
export function routeFor(settings: AiSettings, job: string): JobRoute | null {
  const table = ROUTES[job];
  if (!table) return null;
  const r = applyJobSetting(table, settings.jobs[job]);
  return settings.askFirst.includes(job) && !r.alwaysAsk ? { ...r, alwaysAsk: true } : r;
}

const isAi = (r: Route): r is Extract<Route, { provider: "claude" | "gemini" }> =>
  r.provider === "claude" || r.provider === "gemini";
const sameRoute = (a: Route, b: Route) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The cheaper option an approval can take (4.3): the job's lean route in place of its normal one, when
 * the lean route uses an AI and differs. Null when there is no cheaper AI route.
 */
export function lighterRoute(job: JobRoute): JobRoute | null {
  if (!isAi(job.lean) || !isAi(job.normal) || sameRoute(job.lean, job.normal)) return null;
  return { ...job, normal: job.lean };
}

const MODEL_NAME: Record<ModelKey, string> = {
  haiku: "Haiku 5.5",
  sonnet: "Sonnet 5.5",
  opus: "Opus 5.5",
};

/** A route in words, for the page: "Sonnet 5.5 at medium", "Gemini at low". */
export function routeLabel(r: Route): string {
  if (r.provider === "claude") {
    const k = modelKey(r.model);
    return `${k ? MODEL_NAME[k] : r.model} at ${r.effort}`;
  }
  if (r.provider === "gemini") return `Gemini at ${r.effort}`;
  return r.provider === "rules" ? "No AI" : "Waits";
}

/** The model key for a pinned Claude model id, for the page. */
export const modelKey = (model: string): ModelKey | null =>
  (Object.keys(MODELS) as ModelKey[]).find((k) => MODELS[k] === model) ?? null;

// ---------- what the runner last saw ----------

export interface ProviderStatus {
  /** Gemini: whether the executor found agy. Claude: null (the executor does not say). */
  installed: boolean | null;
  /** From the last run: true after a success, false after a sign-in failure, null before any. */
  signedIn: boolean | null;
  lastOkAt: string | null;
  lastFailAt: string | null;
  /** The last failure, shortened. */
  lastError: string | null;
  /** Gemini only: set aside after a failure until this time. */
  pausedUntil: string | null;
}

export interface AiStatus {
  /** When the runner last wrote here. */
  seenAt: string | null;
  /** Whether the runner reached the AI executor, and why not. */
  executor: { reachable: boolean; error: string | null } | null;
  /** Which provider the runner tries first (RUNNER_PREFER on the server). */
  order: "gemini-first" | "claude-first" | null;
  claude: ProviderStatus;
  gemini: ProviderStatus;
}

const EMPTY_PROVIDER: ProviderStatus = {
  installed: null,
  signedIn: null,
  lastOkAt: null,
  lastFailAt: null,
  lastError: null,
  pausedUntil: null,
};

export const EMPTY_AI_STATUS: AiStatus = {
  seenAt: null,
  executor: null,
  order: null,
  claude: { ...EMPTY_PROVIDER },
  gemini: { ...EMPTY_PROVIDER },
};

/** How long an error kept in the status may be. */
export const STATUS_ERROR_MAX = 300;

const str = (v: unknown) => (typeof v === "string" ? v : null);
const bool = (v: unknown) => (typeof v === "boolean" ? v : null);

function readProvider(raw: unknown): ProviderStatus {
  if (!isObject(raw)) return { ...EMPTY_PROVIDER };
  return {
    installed: bool(raw.installed),
    signedIn: bool(raw.signedIn),
    lastOkAt: str(raw.lastOkAt),
    lastFailAt: str(raw.lastFailAt),
    lastError: str(raw.lastError)?.slice(0, STATUS_ERROR_MAX) ?? null,
    pausedUntil: str(raw.pausedUntil),
  };
}

/** The stored status, with anything missing or malformed as unknown. */
export function readAiStatus(raw: unknown): AiStatus {
  if (!isObject(raw)) return structuredClone(EMPTY_AI_STATUS);
  const ex = isObject(raw.executor) ? raw.executor : null;
  return {
    seenAt: str(raw.seenAt),
    executor:
      ex && typeof ex.reachable === "boolean"
        ? { reachable: ex.reachable, error: str(ex.error) }
        : null,
    order: raw.order === "gemini-first" || raw.order === "claude-first" ? raw.order : null,
    claude: readProvider(raw.claude),
    gemini: readProvider(raw.gemini),
  };
}

export interface AiStatusPatch {
  seenAt?: string;
  executor?: AiStatus["executor"];
  order?: AiStatus["order"];
  claude?: Partial<ProviderStatus>;
  gemini?: Partial<ProviderStatus>;
}

/** The status with a patch over it, provider fields one by one. */
export function mergeAiStatus(cur: AiStatus, patch: AiStatusPatch): AiStatus {
  const out: AiStatus = { ...cur, claude: { ...cur.claude }, gemini: { ...cur.gemini } };
  if (patch.seenAt !== undefined) out.seenAt = patch.seenAt;
  if (patch.executor !== undefined) out.executor = patch.executor;
  if (patch.order !== undefined) out.order = patch.order;
  for (const p of PROVIDERS) Object.assign(out[p], patch[p] ?? {});
  for (const p of PROVIDERS)
    out[p].lastError = out[p].lastError?.slice(0, STATUS_ERROR_MAX) ?? null;
  return out;
}

/** What one run tells about its provider. */
export function runStatus(
  ok: boolean,
  failure: "auth" | "quota" | "other" | null,
  error: string | null,
  at: Date,
): Partial<ProviderStatus> {
  if (ok) return { signedIn: true, lastOkAt: at.toISOString() };
  return {
    ...(failure === "auth" && { signedIn: false }),
    lastFailAt: at.toISOString(),
    lastError: (error ?? "failed").slice(0, STATUS_ERROR_MAX),
  };
}

/** The runner writes at least this often while it runs; older than RUNNER_QUIET_MS, it is not running. */
export const STATUS_HEARTBEAT_MS = 5 * 60_000;
export const RUNNER_QUIET_MS = 15 * 60_000;

export type SignIn =
  | "signed-in"
  | "signed-out"
  | "not-installed"
  | "unknown"
  /** Turned off in settings. */
  | "off";

/** One word for a provider's state on the page. */
export function signInState(status: AiStatus, settings: AiSettings, p: Provider): SignIn {
  if (!settings.providers[p]) return "off";
  const s = status[p];
  if (s.installed === false) return "not-installed";
  if (s.signedIn === true) return "signed-in";
  if (s.signedIn === false) return "signed-out";
  return "unknown";
}

/** Whether the runner has been heard from lately. */
export const runnerQuiet = (status: AiStatus, now: Date) =>
  !status.seenAt || now.getTime() - new Date(status.seenAt).getTime() > RUNNER_QUIET_MS;
