import { describe, expect, it } from "vitest";
import { buildGraph, ref } from "./graph";
import { affected } from "./marking";

const graph = buildGraph();
const w = "han-86";

describe("marking a camo", () => {
  it("fills in the Military levels below it", () => {
    expect(affected(graph, ref.military(w, 3), true).sort()).toEqual(
      [1, 2, 3].map((i) => ref.military(w, i)),
    );
  });

  it("fills a Platinum's whole ladder on that weapon only", () => {
    const refs = affected(graph, ref.platinum(w), true);
    expect(refs).toHaveLength(8 + 3 + 2);
    expect(refs.every((r) => r.startsWith(`mw4:${w}:`))).toBe(true);
  });

  it("unmarking removes what came after, and nothing before", () => {
    const refs = affected(graph, ref.gold(w), false);
    expect(refs.sort()).toEqual([ref.gold(w), ref.harmonicBreak(w), ref.platinum(w)].sort());
    // Military 7 takes Military 8 with it, and the Gold, Platinum and Harmonic Break that need them.
    expect(affected(graph, ref.military(w, 7), false)).toHaveLength(2 + 3);
  });

  it("marks a Mastery camo alone, and refuses gates, rewards and unknown refs", () => {
    expect(affected(graph, ref.mastery("chiral"), true)).toEqual([ref.mastery("chiral")]);
    expect(affected(graph, ref.platinumGate, true)).toEqual([]);
    expect(affected(graph, ref.divergence, true)).toEqual([]);
    expect(affected(graph, "mw4:nope:gold", true)).toEqual([]);
  });
});
