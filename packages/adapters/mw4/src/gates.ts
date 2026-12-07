// Rules only, no AI: given the camos a player has, which are done, open or locked, and how far each
// gate is. Works on any graph of the same shape, so a fix to the pack changes the answer, not this code.
import type { Graph } from "./graph";

export type NodeState = {
  state: "done" | "open" | "locked";
  /** For gates: how many sources are done, and how many are needed. */
  have?: number;
  need?: number;
};

/** Nodes in an order where every prerequisite comes first. Throws on a cycle. */
export function topoOrder(graph: Graph): string[] {
  const incoming = new Map(graph.nodes.map((n) => [n.ref, 0]));
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!incoming.has(e.from) || !incoming.has(e.to)) {
      throw new Error(`Edge ${e.from} -> ${e.to} names a missing node`);
    }
    incoming.set(e.to, incoming.get(e.to)! + 1);
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  }
  const queue = [...incoming].filter(([, k]) => k === 0).map(([r]) => r);
  const order: string[] = [];
  while (queue.length) {
    const r = queue.shift()!;
    order.push(r);
    for (const to of out.get(r) ?? []) {
      incoming.set(to, incoming.get(to)! - 1);
      if (incoming.get(to) === 0) queue.push(to);
    }
  }
  if (order.length !== graph.nodes.length) throw new Error("The graph has a cycle");
  return order;
}

/**
 * The state of every node. A camo the player marked done counts as done even if the graph says it
 * should still be locked: the player's in-game state wins over the pack.
 */
export function evaluate(graph: Graph, done: ReadonlySet<string>): Map<string, NodeState> {
  const byRef = new Map(graph.nodes.map((n) => [n.ref, n]));
  const into = new Map<string, Graph["edges"]>();
  for (const e of graph.edges) into.set(e.to, [...(into.get(e.to) ?? []), e]);

  const result = new Map<string, NodeState>();
  const isDone = (r: string) => result.get(r)?.state === "done";
  for (const r of topoOrder(graph)) {
    const node = byRef.get(r)!;
    const edges = into.get(r) ?? [];
    const groups = edges.filter((e) => e.kind === "N_OF_M");
    const unlocked = edges.filter((e) => e.kind === "REQUIRES").every((e) => isDone(e.from));

    if (node.criteria.kind === "gate") {
      const have = groups.filter((e) => isDone(e.from)).length;
      const need = groups[0]?.n ?? 0;
      result.set(r, { state: have >= need ? "done" : "locked", have, need });
    } else if (node.criteria.kind === "reward") {
      result.set(r, { state: unlocked ? "done" : "locked" });
    } else if (done.has(r)) {
      result.set(r, { state: "done" });
    } else {
      result.set(r, { state: unlocked ? "open" : "locked" });
    }
  }
  return result;
}
