// How the packer spreads tasks over days and hours (3.4.1): the controls on /planner > Tuning.
// Stored as JSON on the account; anything missing or out of range reads as the default.
import { SLOT, type Play } from "./availability";
import type { PackMode, PackOptions } from "./pack";
import { DAY_MINUTES } from "./time";

export interface PlanSettings {
  /** The hours unpainted time counts as free, in minutes of the day. */
  playFromMin: number;
  playToMin: number;
  /** The weekdays the packer plans, Monday first. */
  playDays: boolean[];
  /** Most minutes of tasks in a day; null: no limit. */
  maxPerDayMin: number | null;
  /** Most minutes one game or project gets in a day; null: no limit. */
  capPerGameMin: number | null;
  breakAfterMin: number;
  breakMin: number;
  minBlockMin: number;
  mode: PackMode;
}

export const DEFAULT_SETTINGS: PlanSettings = {
  playFromMin: 10 * 60,
  playToMin: 23 * 60,
  playDays: [true, true, true, true, true, true, true],
  maxPerDayMin: 6 * 60,
  capPerGameMin: 3 * 60,
  breakAfterMin: 90,
  breakMin: 30,
  minBlockMin: 30,
  mode: "focus",
};

export class SettingsError extends Error {}

const onGrid = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= lo && n <= hi && n % SLOT === 0;
const limit = (n: unknown) => n === null || onGrid(n, SLOT, DAY_MINUTES);

/** Checks a full set of settings; throws SettingsError with a reason the page can show. */
export function checkSettings(s: PlanSettings): PlanSettings {
  if (!onGrid(s.playFromMin, 0, DAY_MINUTES - SLOT) || !onGrid(s.playToMin, SLOT, DAY_MINUTES))
    throw new SettingsError("Play hours are on the half hour, within the day.");
  if (s.playToMin <= s.playFromMin)
    throw new SettingsError("Play hours must end after they start.");
  if (
    !Array.isArray(s.playDays) ||
    s.playDays.length !== 7 ||
    s.playDays.some((d) => typeof d !== "boolean")
  )
    throw new SettingsError("Play days are seven yes-or-no values.");
  if (!limit(s.maxPerDayMin) || !limit(s.capPerGameMin))
    throw new SettingsError("Daily limits are half-hours, up to a day, or no limit.");
  if (!onGrid(s.breakAfterMin, SLOT, DAY_MINUTES))
    throw new SettingsError("Break after: half-hours, up to a day.");
  if (!onGrid(s.breakMin, SLOT, 4 * 60))
    throw new SettingsError("A break is 30 minutes to 4 hours.");
  if (!onGrid(s.minBlockMin, SLOT, 4 * 60) || s.minBlockMin > s.breakAfterMin)
    throw new SettingsError(
      "The shortest block is 30 minutes to 4 hours, and no longer than the time before a break.",
    );
  if (s.mode !== "focus" && s.mode !== "spread")
    throw new SettingsError("Mode is focus or spread.");
  return {
    playFromMin: s.playFromMin,
    playToMin: s.playToMin,
    playDays: [...s.playDays],
    maxPerDayMin: s.maxPerDayMin,
    capPerGameMin: s.capPerGameMin,
    breakAfterMin: s.breakAfterMin,
    breakMin: s.breakMin,
    minBlockMin: s.minBlockMin,
    mode: s.mode,
  };
}

/** Stored settings over the defaults, field by field; a field that does not check keeps its default. */
export function readSettings(raw: unknown): PlanSettings {
  const out: PlanSettings = { ...DEFAULT_SETTINGS, playDays: [...DEFAULT_SETTINGS.playDays] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PlanSettings)[]) {
    if (!(key in o)) continue;
    const trial = { ...out, [key]: o[key] } as PlanSettings;
    try {
      Object.assign(out, checkSettings(trial));
    } catch {
      // Keep the default for this field.
    }
  }
  return out;
}

export const playOf = (s: PlanSettings): Play => ({
  fromMin: s.playFromMin,
  toMin: s.playToMin,
  days: s.playDays,
});

export const packOptionsOf = (
  s: PlanSettings,
): Pick<
  PackOptions,
  "breakAfterMin" | "breakMin" | "capPerDayMin" | "maxPerDayMin" | "minBlockMin" | "mode"
> => ({
  breakAfterMin: s.breakAfterMin,
  breakMin: s.breakMin,
  capPerDayMin: s.capPerGameMin,
  maxPerDayMin: s.maxPerDayMin,
  minBlockMin: s.minBlockMin,
  mode: s.mode,
});
