import { describe, expect, it } from "vitest";
import { WEAPONS } from "./data";
import { evaluate, topoOrder } from "./gates";
import { buildGraph, ref } from "./graph";

const graph = buildGraph();
const ars = WEAPONS.filter((w) => w.class === "assault-rifle");
const han = "han-86";

/** Every Military and Special camo of a weapon, plus its Gold. */
const toGold = (w: (typeof WEAPONS)[number]) => [
  ...w.military.map((_, i) => ref.military(w.id, i + 1)),
  ...w.special.map((s) => ref.special(w.id, s.name)),
  ref.gold(w.id),
];

describe("mw4 graph", () => {
  it("has one node per camo, unique refs and no cycles", () => {
    // 37 weapons x (8 Military + 3 Special + 3 completionist + 4 Prestige),
    // 9 class gates, 2 count gates, Divergence and 6 Mastery camos.
    expect(graph.nodes).toHaveLength(37 * 18 + 9 + 2 + 1 + 6);
    expect(new Set(graph.nodes.map((n) => n.ref)).size).toBe(graph.nodes.length);
    expect(() => topoOrder(graph)).not.toThrow();
    for (const n of graph.nodes) expect(n.confidence).toBeGreaterThan(0);
  });

  it("starts with every Military and Special camo open and every gate locked", () => {
    const s = evaluate(graph, new Set());
    expect(s.get(ref.military(han, 1))?.state).toBe("open");
    expect(s.get(ref.special(han, "Smoke"))?.state).toBe("open");
    expect(s.get(ref.gold(han))?.state).toBe("locked");
    expect(s.get(ref.classGold("assault-rifle"))).toEqual({ state: "locked", have: 0, need: 9 });
    expect(s.get(ref.platinumGate)).toEqual({ state: "locked", have: 0, need: 33 });
    expect(s.get(ref.divergence)?.state).toBe("locked");
  });

  it("opens Gold after the weapon's Military and Special camos", () => {
    const w = WEAPONS.find((x) => x.id === han)!;
    const s = evaluate(graph, new Set(toGold(w).slice(0, -1)));
    expect(s.get(ref.gold(han))?.state).toBe("open");
  });

  it("opens Platinum only when every weapon of the class has Gold", () => {
    const allButOne = new Set(ars.slice(0, -1).flatMap(toGold));
    let s = evaluate(graph, allButOne);
    expect(s.get(ref.classGold("assault-rifle"))).toEqual({ state: "locked", have: 8, need: 9 });
    expect(s.get(ref.platinum(han))?.state).toBe("locked");

    s = evaluate(graph, new Set(ars.flatMap(toGold)));
    expect(s.get(ref.classGold("assault-rifle"))?.state).toBe("done");
    expect(s.get(ref.platinum(han))?.state).toBe("open");
    // Other classes are untouched.
    expect(s.get(ref.platinum("vel-46"))?.state).toBe("locked");
  });

  it("opens Harmonic Break at 33 Platinums, and Divergence and Mastery at 33 Harmonic Breaks", () => {
    const all = WEAPONS.flatMap((w) => [...toGold(w), ref.platinum(w.id)]);
    const platinums = new Set(all);
    let s = evaluate(graph, platinums);
    expect(s.get(ref.platinumGate)).toEqual({ state: "done", have: 37, need: 33 });
    expect(s.get(ref.harmonicBreak(han))?.state).toBe("open");

    const hb = WEAPONS.slice(0, 33).map((w) => ref.harmonicBreak(w.id));
    s = evaluate(graph, new Set([...all, ...hb.slice(0, 32)]));
    expect(s.get(ref.harmonicGate)).toEqual({ state: "locked", have: 32, need: 33 });
    expect(s.get(ref.divergence)?.state).toBe("locked");
    expect(s.get(ref.mastery("chiral"))?.state).toBe("locked");

    s = evaluate(graph, new Set([...all, ...hb]));
    expect(s.get(ref.divergence)?.state).toBe("done");
    expect(s.get(ref.mastery("chiral"))?.state).toBe("open");
  });

  it("keeps a camo the player has, even when the pack says it should be locked", () => {
    const s = evaluate(graph, new Set([ref.platinum(han)]));
    expect(s.get(ref.platinum(han))?.state).toBe("done");
  });

  it("runs the Prestige track in order", () => {
    const s = evaluate(graph, new Set([ref.prestige(han, "pyroclast")]));
    expect(s.get(ref.prestige(han, "pyroclast-terminus"))?.state).toBe("open");
    expect(s.get(ref.prestige(han, "pyroclast-scatter"))?.state).toBe("locked");
  });

  it("uses the Signal 50's own DMZ counts and lowers confidence where the data is unsure", () => {
    const plat = graph.nodes.find((n) => n.ref === ref.platinum("signal-50"))!;
    expect(plat.criteria.kind === "challenge" && plat.criteria.target.dmz).toBe(200);
    const kg7 = graph.nodes.find((n) => n.ref === ref.platinum("kg-7-vulcan"))!;
    expect(kg7.criteria.kind === "challenge" && kg7.criteria.target.dmz).toBe(150);
    const conf = (r: string) => graph.nodes.find((n) => n.ref === r)!.confidence;
    expect(conf(ref.gold("axion"))).toBeLessThan(conf(ref.gold(han)));
    expect(conf(ref.gold("jokr"))).toBeLessThan(conf(ref.gold(han)));
  });
});
