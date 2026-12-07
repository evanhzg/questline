// What one tap changes. Within a weapon the ladder is strict (Gold means its Military and Special
// camos are done), so marking a camo also marks what comes before it on that weapon, and unmarking
// it also unmarks what came after. Gates look at other weapons, so they are never filled in.
import type { Graph, GraphNode } from "./graph";

const weaponOf = (n: GraphNode) => ("weapon" in n.criteria ? n.criteria.weapon : undefined);

/** Whether a person can mark this node. Gates and rewards follow from other camos. */
export const markable = (n: GraphNode) =>
  n.criteria.kind !== "gate" && n.criteria.kind !== "reward";

/** The refs that change when `target` is marked done (or not). Empty if it cannot be marked. */
export function affected(graph: Graph, target: string, done: boolean): string[] {
  const byRef = new Map(graph.nodes.map((n) => [n.ref, n]));
  const start = byRef.get(target);
  if (!start || !markable(start)) return [];
  const weapon = weaponOf(start);
  const found = new Set([target]);
  const queue = [target];
  while (weapon && queue.length) {
    const at = queue.shift()!;
    for (const e of graph.edges) {
      if (e.kind !== "REQUIRES" || (done ? e.to : e.from) !== at) continue;
      const next = byRef.get(done ? e.from : e.to)!;
      if (found.has(next.ref) || !markable(next) || weaponOf(next) !== weapon) continue;
      found.add(next.ref);
      queue.push(next.ref);
    }
  }
  return [...found];
}
