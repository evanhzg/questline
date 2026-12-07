import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "@questline/db";
import { buildGraph, PACK_VERSION, ref } from "./graph";
import { loadPack } from "./load";

const ready = !!process.env.DATABASE_URL;

describe.skipIf(!ready)("loading the pack", () => {
  const db = ready ? createDb(process.env.DATABASE_URL) : (null as never);
  afterAll(() => db?.$disconnect());
  const graph = buildGraph();

  it("writes every node and edge, and a second run changes nothing", async () => {
    const first = await loadPack(db);
    expect(first).toMatchObject({ nodes: graph.nodes.length, edges: graph.edges.length, stale: 0 });
    const second = await loadPack(db);
    expect(second.packId).toBe(first.packId);

    const pack = await db.knowledgePack.findUniqueOrThrow({
      where: { gameKey_version: { gameKey: "mw4", version: PACK_VERSION } },
      include: { _count: { select: { nodes: true } } },
    });
    expect(pack._count.nodes).toBe(graph.nodes.length);
    const edges = await db.edge.count({ where: { from: { packId: pack.id } } });
    expect(edges).toBe(graph.edges.length);

    const gate = await db.node.findUniqueOrThrow({
      where: { packId_packRef: { packId: pack.id, packRef: ref.platinumGate } },
      include: { incoming: true },
    });
    expect(gate.incoming).toHaveLength(37);
    expect(gate.incoming.every((e) => e.kind === "N_OF_M" && e.n === 33 && e.m === 37)).toBe(true);
  }, 60_000);
});
