// The nightly re-plan (3.3): once a day, after 03:00 in the owner's time zone, the packer plans today
// and the six days after it again, so the plan follows the tasks and calendars as they change.
import type { PackSummary } from "@questline/planner/store";
import { dayIn, wallClock } from "@questline/planner/time";

/** 03:00, in minutes from midnight in the account's zone. */
export const NIGHTLY_AT_MIN = 3 * 60;

export interface NightlyDeps {
  /** The account's time zone. */
  zone(): Promise<string>;
  /** Plans the coming days (packPlan in @questline/planner/store). */
  pack(now: Date): Promise<PackSummary>;
  log?: (msg: string) => void;
}

/** Kept between ticks: the date the nightly re-plan last ran for. */
export interface NightlyState {
  doneFor: string | null;
}

/**
 * Runs the nightly re-plan once per date, at the first look after 03:00. A runner that was down at
 * 03:00 runs it when it comes back; a restart the same day plans again, which keeps unchanged blocks.
 */
export async function nightly(
  deps: NightlyDeps,
  state: NightlyState,
  now: Date,
): Promise<PackSummary | null> {
  const tz = await deps.zone();
  const day = dayIn(now, tz);
  const w = wallClock(now, tz);
  if (state.doneFor === day || w.hour * 60 + w.minute < NIGHTLY_AT_MIN) return null;
  const summary = await deps.pack(now);
  state.doneFor = day;
  deps.log?.(
    `nightly re-plan ${summary.from} to ${summary.to}: ${summary.blocks} blocks ` +
      `(${summary.created} new, ${summary.removed} removed), ${summary.unplaced.length} task(s) left over`,
  );
  return summary;
}
