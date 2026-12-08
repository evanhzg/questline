// The gta6-completion pack as an objective graph, in the same shape as mw4-camos: one node per checklist
// line and per trophy, the 100% figure as a gate, and edges from a prerequisite to what it unlocks.
import {
  CHAPTER_ENDS,
  CROSS_CHECKED_TROPHIES,
  LINES,
  TROPHIES,
  type Grade,
  type GroupId,
  type Line,
  type Trophy,
  type Unit,
} from "./data";

export const PACK_VERSION = "launch";

export type Criteria =
  /** A 100% checklist line: done when its counter reaches the target. */
  | {
      kind: "line";
      group: GroupId;
      unit: Unit;
      target: number;
      total?: number;
      weight: number;
      notes?: string[];
    }
  | {
      kind: "trophy";
      grade: Grade;
      hidden: boolean;
      text: string;
      chapter?: number;
      character?: "jason" | "lucia";
      counts?: { line: string; target: number };
      notes?: string[];
    }
  /** Reached when enough of its N_OF_M sources are done; never marked by hand. */
  | { kind: "gate"; label: string; confidence: number };

export type GraphNode = { ref: string; title: string; criteria: Criteria; confidence: number };
export type GraphEdge = {
  from: string;
  to: string;
  kind: "REQUIRES" | "N_OF_M";
  n?: number;
  m?: number;
};
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

export const ref = {
  line: (id: string) => `gta6:line:${id}`,
  trophy: (id: string) => `gta6:trophy:${id}`,
  completion: "gta6:completion",
};

const PLATINUM = "vice-got-a-price";
const LONG_ROAD = "a-long-road";

const trophyConfidence = (t: Trophy) => (CROSS_CHECKED_TROPHIES.has(t.id) ? 0.75 : 0.6);

export function buildGraph(lines: Line[] = LINES, trophies: Trophy[] = TROPHIES): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const requires = (from: string, to: string) => edges.push({ from, to, kind: "REQUIRES" });
  const nOfM = (sources: string[], to: string) =>
    sources.forEach((from) =>
      edges.push({ from, to, kind: "N_OF_M", n: sources.length, m: sources.length }),
    );

  for (const l of lines) {
    const { id, name, group, unit, target, total, weight, notes } = l;
    nodes.push({
      ref: ref.line(id),
      title: name,
      criteria: {
        kind: "line",
        group,
        unit,
        target,
        ...(total === undefined ? {} : { total }),
        weight,
        ...(notes ? { notes } : {}),
      },
      confidence: l.confidence,
    });
  }
  nodes.push({
    ref: ref.completion,
    title: "100% Completion",
    criteria: { kind: "gate", label: "100% Completion", confidence: 0.8 },
    confidence: 0.8,
  });
  nOfM(
    lines.map((l) => ref.line(l.id)),
    ref.completion,
  );

  for (const t of trophies) {
    const { id, name, grade, hidden, text, chapter, character, counts, notes } = t;
    nodes.push({
      ref: ref.trophy(id),
      title: name,
      criteria: {
        kind: "trophy",
        grade,
        hidden,
        text,
        ...(chapter ? { chapter } : {}),
        ...(character ? { character } : {}),
        ...(counts ? { counts } : {}),
        ...(notes ? { notes } : {}),
      },
      confidence: trophyConfidence(t),
    });
  }
  const has = new Set(trophies.map((t) => t.id));

  // The story runs in order: a chapter's trophies wait for the end of the chapter before it, and the
  // story line is done with the final mission.
  for (const t of trophies) {
    if (!t.chapter) continue;
    const before =
      t.chapter > 1
        ? CHAPTER_ENDS[t.chapter - 1]
        : t.id === CHAPTER_ENDS[1]
          ? "just-like-paradise"
          : undefined;
    if (before && has.has(before)) requires(ref.trophy(before), ref.trophy(t.id));
  }
  const finale = CHAPTER_ENDS[5]!;
  if (has.has(finale) && lines.some((l) => l.id === "story")) {
    requires(ref.trophy(finale), ref.line("story"));
  }

  if (has.has(LONG_ROAD)) requires(ref.completion, ref.trophy(LONG_ROAD));
  if (has.has(PLATINUM)) {
    nOfM(
      trophies.filter((t) => t.id !== PLATINUM).map((t) => ref.trophy(t.id)),
      ref.trophy(PLATINUM),
    );
  }

  return { nodes, edges };
}
