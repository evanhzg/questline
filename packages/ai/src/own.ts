// Friends' own AI (7.5): the rules the website and the key runner share. No database, no secrets.

/** The monthly cap on a friend's API key, in US dollars: a default, and the range they may set. */
export const DEFAULT_CAP_USD = 5;
export const CAP_MIN_USD = 1;
export const CAP_MAX_USD = 100;

/** The jobs a friend's key may run: their own questions and plans, never the owner's pack work. */
export const KEY_JOBS = ["ping", "ask", "nightly_plan"] as const;
export const isKeyJob = (job: string) => (KEY_JOBS as readonly string[]).includes(job);

/** The cap in force: the friend's, or the default when they set none. */
export const capOf = (capUsd: number | null | undefined) => capUsd ?? DEFAULT_CAP_USD;

export const isCap = (n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= CAP_MIN_USD && (n as number) <= CAP_MAX_USD;

/** The cap's month: from the first of the month, UTC. */
export const monthStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * What one run may spend: the job's own guard, but never more than is left of the month's cap.
 * Null when the cap is reached: the run does not start.
 */
export function runBudget(jobMaxUsd: number, capUsd: number, spentUsd: number): number | null {
  const left = Math.round((capUsd - spentUsd) * 100) / 100;
  if (left < 0.01) return null;
  return Math.min(jobMaxUsd, left);
}
