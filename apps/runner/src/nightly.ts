// The nightly pass. Once a day, after 03:00 in the owner's time zone:
// 1. the packer plans today and the six days after it again (3.3), with no AI;
// 2. the AI goal pass (3.4) is queued for today's blocks, as the `nightly_plan` job, which the quota
//    governor runs like any other (Gemini first, Claude, or the packer's plain goals when paused);
// 3. weekly estimate recalibration (7.3), rules only, on Sunday after 03:00;
// 4. evolution signals (7.2) are scanned by rules with cooldowns, writing proposals that cite evidence.
import type { ScanEvolutionResult } from "@questline/planner/evolution-store";
import type { RecalibrateResult } from "@questline/planner/recalibrate-store";
import type { PackSummary } from "@questline/planner/store";
import { dayIn, wallClock } from "@questline/planner/time";

/** 03:00, in minutes from midnight in the account's zone. */
export const NIGHTLY_AT_MIN = 3 * 60;
/** The job that writes each block's goal, success criterion and check-in question. */
export const GOAL_JOB = "nightly_plan";

export interface NightlyDeps {
  /** The account's time zone. */
  zone(): Promise<string>;
  /** Plans the coming days (packPlan in @questline/planner/store). */
  pack(now: Date): Promise<PackSummary>;
  /** True when the goal pass was already queued for this date, however it ended. */
  goalsQueued?(day: string): Promise<boolean>;
  /** Queues the goal pass for this date; returns the run's id. */
  queueGoals?(day: string): Promise<string>;
  /** Weekly estimate recalibration (7.3), rules only; null when not due yet. */
  recalibrate?(now: Date): Promise<RecalibrateResult | null>;
  /** Scans metrics, sessions, check-ins and skips for evolution signals (7.2), no AI. */
  scanEvolution?(now: Date): Promise<ScanEvolutionResult>;
  log?: (msg: string) => void;
}

/** Kept between ticks: the date the nightly pass last ran for. */
export interface NightlyState {
  doneFor: string | null;
}

/**
 * Runs the nightly pass once per date, at the first look after 03:00. A runner that was down at
 * 03:00 runs it when it comes back; a restart the same day plans again, which keeps unchanged blocks,
 * and never queues the goal pass twice for one date.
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
  deps.log?.(
    `nightly re-plan ${summary.from} to ${summary.to}: ${summary.blocks} blocks ` +
      `(${summary.created} new, ${summary.removed} removed), ${summary.unplaced.length} task(s) left over`,
  );
  if (deps.queueGoals && deps.goalsQueued) {
    const blocks = summary.taskBlocks[day] ?? 0;
    if (!blocks) deps.log?.(`no task blocks on ${day}: no goal pass`);
    else if (await deps.goalsQueued(day)) deps.log?.(`goal pass for ${day} already queued`);
    else {
      // Queued first: `log?.()` would skip evaluating its argument when there is no log.
      const id = await deps.queueGoals(day);
      deps.log?.(`goal pass for ${day} queued as ${id}`);
    }
  }
  if (deps.recalibrate) {
    try {
      const r = await deps.recalibrate(now);
      if (r) {
        deps.log?.(
          `weekly recalibration: ${r.paces} pace(s), ${r.applied} applied, ${r.waiting} waiting` +
            (r.refused ? `, ${r.refused} refused` : ""),
        );
      }
    } catch (err) {
      deps.log?.(
        `weekly recalibration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (deps.scanEvolution) {
    try {
      const evo = await deps.scanEvolution(now);
      if (evo.created > 0 || evo.detected > 0) {
        deps.log?.(
          `evolution signals: ${evo.detected} detected, ${evo.created} proposed` +
            (evo.skippedCooldown ? ` (${evo.skippedCooldown} on cooldown)` : ""),
        );
      }
    } catch (err) {
      deps.log?.(`evolution scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  state.doneFor = day;
  return summary;
}
