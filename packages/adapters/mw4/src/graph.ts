// The mw4-camos pack as an objective graph: one node per camo, gates as their own nodes, and edges that
// run from a prerequisite to what it unlocks. This is what goes into the Node and Edge tables.
import {
  CLASSES,
  COMPLETIONIST,
  GATES,
  MASTERY,
  MODES,
  PRESTIGE,
  WEAPONS,
  type Challenge,
  type ClassId,
  type Mode,
  type Weapon,
} from "./data";

export const PACK_VERSION = "launch";

export type Criteria =
  | { kind: "level"; weapon: string; level: number }
  | {
      kind: "challenge";
      weapon?: string;
      track: "special" | "gold" | "platinum" | "harmonic-break" | "mastery";
      text: Partial<Challenge>;
      target: Partial<Record<Mode, number>>;
    }
  | { kind: "prestige"; weapon: string; text: string }
  /** Reached when enough of its N_OF_M sources are done; never marked by hand. */
  | { kind: "gate"; label: string; confidence: number }
  /** Granted once its prerequisites are done (Divergence). */
  | { kind: "reward"; text: string };

export type GraphNode = {
  ref: string;
  title: string;
  criteria: Criteria;
  /** Lower when the values came from a page summary or the class was inferred. */
  confidence: number;
};
export type GraphEdge = {
  from: string;
  to: string;
  kind: "REQUIRES" | "N_OF_M";
  n?: number;
  m?: number;
};
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export const ref = {
  military: (w: string, i: number) => `mw4:${w}:military-${i}`,
  special: (w: string, name: string) => `mw4:${w}:${slug(name)}`,
  gold: (w: string) => `mw4:${w}:gold`,
  platinum: (w: string) => `mw4:${w}:platinum`,
  harmonicBreak: (w: string) => `mw4:${w}:harmonic-break`,
  prestige: (w: string, id: string) => `mw4:${w}:${id}`,
  classGold: (c: ClassId) => `mw4:gate:gold:${c}`,
  platinumGate: `mw4:gate:platinum-${GATES.harmonicBreak.count}`,
  harmonicGate: `mw4:gate:harmonic-break-${GATES.endgame.count}`,
  divergence: "mw4:divergence",
  mastery: (id: string) => `mw4:mastery:${id}`,
};

/**
 * The number a challenge counts to. "N times" counts the repeats, a single-match feat counts once,
 * anything else counts its first number ("75 longshot kills" counts to 75).
 */
export function targetOf(text: string): number {
  const times = text.match(/(\d+) times\b/);
  if (times) return Number(times[1]);
  if (/\bin a (single )?match\b/.test(text)) return 1;
  const first = text.match(/\d+/);
  if (!first) throw new Error(`No count in "${text}"`);
  return Number(first[0]);
}

const targets = (c: Partial<Challenge>) =>
  Object.fromEntries(MODES.filter((m) => c[m]).map((m) => [m, targetOf(c[m]!)])) as Partial<
    Record<Mode, number>
  >;

const weaponConfidence = (w: Weapon) =>
  Math.round(((w.source.verbatim ? 0.8 : 0.6) - (w.notes ? 0.1 : 0)) * 10) / 10;

export function buildGraph(weapons: Weapon[] = WEAPONS): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const requires = (from: string, to: string) => edges.push({ from, to, kind: "REQUIRES" });
  const nOfM = (sources: string[], to: string, n: number) =>
    sources.forEach((from) => edges.push({ from, to, kind: "N_OF_M", n, m: sources.length }));

  for (const w of weapons) {
    const c = weaponConfidence(w);
    const done = COMPLETIONIST[w.class];
    const ladder = { ...done, ...w.overrides };
    const before: string[] = [];

    w.military.forEach((level, i) => {
      const r = ref.military(w.id, i + 1);
      nodes.push({
        ref: r,
        title: `${w.name}: Military ${i + 1}`,
        criteria: { kind: "level", weapon: w.id, level },
        confidence: c,
      });
      // Weapon levels are cumulative.
      if (i > 0) requires(ref.military(w.id, i), r);
      before.push(r);
    });
    for (const sp of w.special) {
      const { name, ...text } = sp;
      const r = ref.special(w.id, name);
      nodes.push({
        ref: r,
        title: `${w.name}: ${name}`,
        criteria: {
          kind: "challenge",
          weapon: w.id,
          track: "special",
          text,
          target: targets(text),
        },
        confidence: c,
      });
      before.push(r);
    }

    const track = (
      r: string,
      label: string,
      t: "gold" | "platinum" | "harmonic-break",
      text: Challenge,
    ) =>
      nodes.push({
        ref: r,
        title: `${w.name}: ${label}`,
        criteria: { kind: "challenge", weapon: w.id, track: t, text, target: targets(text) },
        confidence: c,
      });
    // Gold waits for the weapon's Military and Special camos; check in game.
    track(ref.gold(w.id), "Gold", "gold", ladder.gold);
    before.forEach((b) => requires(b, ref.gold(w.id)));
    track(ref.platinum(w.id), "Platinum", "platinum", ladder.platinum);
    requires(ref.gold(w.id), ref.platinum(w.id));
    requires(ref.classGold(w.class), ref.platinum(w.id));
    track(ref.harmonicBreak(w.id), "Harmonic Break", "harmonic-break", ladder.harmonicBreak);
    requires(ref.platinum(w.id), ref.harmonicBreak(w.id));
    requires(ref.platinumGate, ref.harmonicBreak(w.id));

    PRESTIGE.forEach((p, i) => {
      const r = ref.prestige(w.id, p.id);
      nodes.push({
        ref: r,
        title: `${w.name}: ${p.name}`,
        criteria: { kind: "prestige", weapon: w.id, text: p.challenge },
        confidence: 0.8,
      });
      if (i > 0) requires(ref.prestige(w.id, PRESTIGE[i - 1]!.id), r);
    });
  }

  for (const [c, label] of Object.entries(CLASSES) as [ClassId, string][]) {
    const members = weapons.filter((w) => w.class === c);
    if (!members.length) continue;
    nodes.push({
      ref: ref.classGold(c),
      title: `Gold on every ${label.replace(/s$/, "").toLowerCase()}`,
      criteria: {
        kind: "gate",
        label: `${label}: Gold`,
        confidence: GATES.platinum.confidence,
      },
      confidence: GATES.platinum.confidence,
    });
    nOfM(
      members.map((w) => ref.gold(w.id)),
      ref.classGold(c),
      members.length,
    );
  }

  const gate = (r: string, title: string, label: string, confidence: number) =>
    nodes.push({ ref: r, title, criteria: { kind: "gate", label, confidence }, confidence });
  const pCount = GATES.harmonicBreak.count;
  gate(
    ref.platinumGate,
    `Platinum on ${pCount} weapons`,
    "Platinum",
    GATES.harmonicBreak.confidence,
  );
  nOfM(
    weapons.map((w) => ref.platinum(w.id)),
    ref.platinumGate,
    pCount,
  );
  const hCount = GATES.endgame.count;
  gate(
    ref.harmonicGate,
    `Harmonic Break on ${hCount} weapons`,
    "Harmonic Break",
    GATES.endgame.confidence,
  );
  nOfM(
    weapons.map((w) => ref.harmonicBreak(w.id)),
    ref.harmonicGate,
    hCount,
  );

  nodes.push({
    ref: ref.divergence,
    title: "Divergence",
    criteria: { kind: "reward", text: `Harmonic Break on ${hCount} weapons, once per account` },
    confidence: GATES.endgame.confidence,
  });
  requires(ref.harmonicGate, ref.divergence);
  for (const m of MASTERY) {
    const text = { [m.mode]: m.challenge };
    nodes.push({
      ref: ref.mastery(m.id),
      title: `Mastery: ${m.name}`,
      criteria: { kind: "challenge", track: "mastery", text, target: targets(text) },
      confidence: GATES.endgame.confidence,
    });
    requires(ref.harmonicGate, ref.mastery(m.id));
  }

  return { nodes, edges };
}
