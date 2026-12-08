import { describe, expect, it } from "vitest";
import { buildGraph, ref, type Graph } from "./graph";

/** Throws if an edge names a missing node or the edges form a cycle. */
function checkAcyclic(g: Graph) {
  const refs = new Set(g.nodes.map((n) => n.ref));
  const out = new Map<string, string[]>();
  for (const e of g.edges) {
    if (!refs.has(e.from) || !refs.has(e.to)) throw new Error(`${e.from} -> ${e.to}`);
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  }
  const state = new Map<string, "open" | "done">();
  const visit = (r: string) => {
    if (state.get(r) === "done") return;
    if (state.get(r) === "open") throw new Error(`cycle at ${r}`);
    state.set(r, "open");
    (out.get(r) ?? []).forEach(visit);
    state.set(r, "done");
  };
  refs.forEach(visit);
}

describe("gta6 graph", () => {
  const g = buildGraph();
  const into = (to: string) => g.edges.filter((e) => e.to === to);

  it("has a node per line and trophy, plus the 100% gate", () => {
    expect(g.nodes).toHaveLength(35 + 55 + 1);
    expect(new Set(g.nodes.map((n) => n.ref)).size).toBe(g.nodes.length);
    expect(() => checkAcyclic(g)).not.toThrow();
  });

  it("reaches 100% with all 35 lines, then A Long Road", () => {
    const gate = into(ref.completion);
    expect(gate).toHaveLength(35);
    expect(gate.every((e) => e.kind === "N_OF_M" && e.n === 35 && e.m === 35)).toBe(true);
    expect(into(ref.trophy("a-long-road"))).toEqual([
      { from: ref.completion, to: ref.trophy("a-long-road"), kind: "REQUIRES" },
    ]);
  });

  it("gives the platinum every other trophy", () => {
    const plat = into(ref.trophy("vice-got-a-price"));
    expect(plat).toHaveLength(54);
    expect(plat.every((e) => e.kind === "N_OF_M" && e.n === 54)).toBe(true);
  });

  it("runs the story in chapter order and ends the story line with the final mission", () => {
    const from = (to: string) => into(ref.trophy(to)).map((e) => e.from);
    expect(from("paradise-lost")).toEqual([ref.trophy("just-like-paradise")]);
    expect(from("trust")).toEqual([ref.trophy("paradise-lost")]);
    expect(from("snow-storm")).toEqual([ref.trophy("top-of-the-world-ma")]);
    expect(into(ref.line("story")).map((e) => e.from)).toEqual([
      ref.trophy("you-gotta-know-when-to-get-off"),
    ]);
  });

  it("scores a single-source trophy below a cross-checked one", () => {
    const c = (r: string) => g.nodes.find((n) => n.ref === r)!.confidence;
    expect(c(ref.trophy("a-long-road"))).toBeGreaterThan(c(ref.trophy("ten-pin")));
  });
});
