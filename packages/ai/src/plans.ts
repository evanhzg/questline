import { AiSettingsError, PROVIDERS, type Provider } from "./settings";

/** One AI subscription, as the owner describes it (4.4). Questline takes no payments and reads none. */
export interface PlanEntry {
  /** The plan's name, as its provider calls it ("Max 5x", "AI Pro"). Empty when not set. */
  plan: string;
  /** A date the plan renews on, YYYY-MM-DD, or null. */
  renewsOn: string | null;
  /** How often it renews; with it, a past date rolls forward. */
  cycle: "month" | "year" | null;
  /** The plan's limits in the owner's words ("5-hour window, weekly cap"). */
  limits: string;
}

export type AiPlans = Record<Provider, PlanEntry>;

export const PLAN_NAME_MAX = 60;
export const PLAN_LIMITS_MAX = 300;
export const EMPTY_PLAN: PlanEntry = { plan: "", renewsOn: null, cycle: null, limits: "" };
export const DEFAULT_AI_PLANS: AiPlans = { claude: EMPTY_PLAN, gemini: EMPTY_PLAN };

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function readEntry(raw: unknown): PlanEntry {
  if (!isObject(raw)) return EMPTY_PLAN;
  return {
    plan: typeof raw.plan === "string" ? raw.plan.slice(0, PLAN_NAME_MAX) : "",
    renewsOn: isIsoDate(raw.renewsOn) ? raw.renewsOn : null,
    cycle: raw.cycle === "month" || raw.cycle === "year" ? raw.cycle : null,
    limits: typeof raw.limits === "string" ? raw.limits.slice(0, PLAN_LIMITS_MAX) : "",
  };
}

/** The stored column, with anything missing or bad replaced by empty. */
export function readAiPlans(raw: unknown): AiPlans {
  const o = isObject(raw) ? raw : {};
  return { claude: readEntry(o.claude), gemini: readEntry(o.gemini) };
}

export type AiPlansChange = Partial<Record<Provider, Partial<PlanEntry>>>;

/** Applies a change to what is stored. Throws AiSettingsError with a reason to show. */
export function changeAiPlans(cur: AiPlans, change: AiPlansChange): AiPlans {
  const next: AiPlans = { ...cur };
  for (const [key, c] of Object.entries(change)) {
    if (!(PROVIDERS as readonly string[]).includes(key))
      throw new AiSettingsError(`Unknown provider "${key}".`);
    const p = key as Provider;
    if (!c) continue;
    const e = { ...cur[p] };
    if (c.plan !== undefined) {
      if (typeof c.plan !== "string" || c.plan.trim().length > PLAN_NAME_MAX)
        throw new AiSettingsError(`A plan name is at most ${PLAN_NAME_MAX} characters.`);
      e.plan = c.plan.trim();
    }
    if (c.limits !== undefined) {
      if (typeof c.limits !== "string" || c.limits.trim().length > PLAN_LIMITS_MAX)
        throw new AiSettingsError(`The limits note is at most ${PLAN_LIMITS_MAX} characters.`);
      e.limits = c.limits.trim();
    }
    if (c.renewsOn !== undefined) {
      if (c.renewsOn !== null && !isIsoDate(c.renewsOn))
        throw new AiSettingsError("A renewal date is a real date, YYYY-MM-DD.");
      e.renewsOn = c.renewsOn;
    }
    if (c.cycle !== undefined) {
      if (c.cycle !== null && c.cycle !== "month" && c.cycle !== "year")
        throw new AiSettingsError("A plan renews monthly or yearly.");
      e.cycle = c.cycle;
    }
    next[p] = e;
  }
  return next;
}

export interface Renewal {
  /** The next renewal, YYYY-MM-DD (rolled forward by the cycle when the date has passed). */
  date: string;
  /** Whole days from today; negative when the date passed and there is no cycle to roll it. */
  days: number;
}

const DAY = 86_400_000;
const utc = (s: string) => {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Adds months to a date, clamping the day (31 January plus one month is the end of February). */
function addMonths(s: string, months: number): string {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const first = Date.UTC(y, m - 1 + months, 1);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return iso(first + (Math.min(d, last) - 1) * DAY);
}

/** The next renewal from a plan's date and cycle, as of `today` (YYYY-MM-DD in the owner's zone). */
export function nextRenewal(e: PlanEntry, today: string): Renewal | null {
  if (!e.renewsOn) return null;
  let date = e.renewsOn;
  if (e.cycle) {
    const step = e.cycle === "month" ? 1 : 12;
    // Rolled from the original date each time, so a 31st does not drift to the 28th for good.
    for (let n = 1; utc(date) < utc(today) && n < 1200; n++) date = addMonths(e.renewsOn, n * step);
  }
  return { date, days: Math.round((utc(date) - utc(today)) / DAY) };
}

/** A renewal within this many days is flagged. */
export const RENEWAL_SOON_DAYS = 7;
