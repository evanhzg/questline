// Rules only, no AI: the 100% figure from the player's counters, overall and per group, and which lines
// are done. Lines give partial credit (see PARTIAL_CREDIT in data.ts); the story counts once it is done.
import { GROUPS, LINES, TROPHIES, type GroupId, type Line, type Trophy } from "./data";

export type LineProgress = {
  id: string;
  have: number;
  target: number;
  points: number;
  done: boolean;
};
export type Completion = {
  /** 0 to 100, rounded down to one decimal so it never shows 100 before it is. */
  percent: number;
  groups: Record<GroupId, { points: number; max: number }>;
  lines: LineProgress[];
};

/** The highest a line's counter goes: all that exist, or a generous bound when no total is known. */
export const maxCount = (line: Line): number =>
  line.unit === "story"
    ? line.target
    : (line.total ?? (line.unit === "dollars" ? 100_000_000 : 100_000));

/** Points a line earns:its weight times the share of its target reached, capped at its weight. */
export function linePoints(line: Line, have: number): number {
  if (line.unit === "story") return have >= line.target ? line.weight : 0;
  return line.weight * Math.min(1, Math.max(0, have) / line.target);
}

export function completion(
  counters: Readonly<Record<string, number>>,
  lines: Line[] = LINES,
): Completion {
  const groups = Object.fromEntries(
    Object.keys(GROUPS).map((g) => [g, { points: 0, max: 0 }]),
  ) as Completion["groups"];
  const out: LineProgress[] = [];
  let points = 0;
  let max = 0;
  for (const l of lines) {
    const have = counters[l.id] ?? 0;
    const p = linePoints(l, have);
    out.push({ id: l.id, have, target: l.target, points: p, done: have >= l.target });
    groups[l.group].points += p;
    groups[l.group].max += l.weight;
    points += p;
    max += l.weight;
  }
  const percent = max ? Math.floor((points / max) * 1000) / 10 : 0;
  return { percent, groups, lines: out };
}

const LONG_ROAD = "a-long-road";
const PLATINUM = "vice-got-a-price";
/** Their counter is only part of the requirement: a mission still follows it. */
const NEEDS_MORE = new Set(["this-was-no-boat-accident"]);

/**
 * The trophies a player has: those marked by hand, plus those the counters prove. A trophy that shares
 * a line's counter is earned at its own target; the story done means every story trophy, as none can
 * be missed; A Long Road follows 100%, and the Platinum follows the other 54.
 */
export function earnedTrophies(
  counters: Readonly<Record<string, number>>,
  marked: Iterable<string> = [],
  trophies: Trophy[] = TROPHIES,
): Set<string> {
  const earned = new Set(marked);
  const { percent, lines } = completion(counters);
  const storyDone = lines.some((l) => l.id === "story" && l.done);
  for (const t of trophies) {
    const shared =
      !NEEDS_MORE.has(t.id) && t.counts && (counters[t.counts.line] ?? 0) >= t.counts.target;
    if (shared || (storyDone && t.chapter)) earned.add(t.id);
  }
  if (percent === 100) earned.add(LONG_ROAD);
  if (trophies.every((t) => t.id === PLATINUM || earned.has(t.id))) earned.add(PLATINUM);
  return earned;
}
