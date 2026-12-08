// Rules only, no AI: the 100% figure from the player's counters, overall and per group, and which lines
// are done. Lines give partial credit (see PARTIAL_CREDIT in data.ts); the story counts once it is done.
import { GROUPS, LINES, type GroupId, type Line } from "./data";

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

/** Points a line earns: its weight times the share of its target reached, capped at its weight. */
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
