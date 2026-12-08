// Writes the pack into KnowledgePack, Node and Edge. Safe to run on every deploy: nodes are updated in
// place by their pack reference, and the pack's edges are replaced. Nodes the pack no longer has are
// kept, since players' progress points at them; they are reported instead.
import type { Db } from "@questline/db";
import {
  CHECKLIST_SCREEN,
  GROUPS,
  LINES,
  PARTIAL_CREDIT,
  PLATFORMS,
  SOURCES,
  TROPHIES,
} from "./data";
import { buildGraph, PACK_VERSION } from "./graph";

export const PACK_CONFIDENCE = 0.75;

export function packContent() {
  return {
    id: `gta6-completion@${PACK_VERSION}`,
    groups: GROUPS,
    lines: LINES,
    trophies: TROPHIES,
    checklistScreen: CHECKLIST_SCREEN,
    partialCredit: PARTIAL_CREDIT,
    platforms: PLATFORMS,
  };
}

export async function loadPack(db: Db) {
  const graph = buildGraph();
  return db.$transaction(
    async (tx) => {
      // Two loads at once (two test files on a fresh database) would both insert the game, so they take turns.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('gta6-pack'))`;
      await tx.game.upsert({
        where: { key: "gta6" },
        create: { key: "gta6", name: "Grand Theft Auto VI" },
        update: {},
      });
      const content = JSON.parse(JSON.stringify(packContent()));
      const pack = await tx.knowledgePack.upsert({
        where: { gameKey_version: { gameKey: "gta6", version: PACK_VERSION } },
        create: {
          gameKey: "gta6",
          version: PACK_VERSION,
          content,
          sources: SOURCES,
          confidence: PACK_CONFIDENCE,
        },
        update: { content, sources: SOURCES, confidence: PACK_CONFIDENCE },
      });

      const ids = new Map<string, string>();
      for (const n of graph.nodes) {
        const criteria = { ...n.criteria, confidence: n.confidence };
        const row = await tx.node.upsert({
          where: { packId_packRef: { packId: pack.id, packRef: n.ref } },
          create: { packId: pack.id, packRef: n.ref, title: n.title, criteria },
          update: { title: n.title, criteria },
          select: { id: true },
        });
        ids.set(n.ref, row.id);
      }

      await tx.edge.deleteMany({ where: { from: { packId: pack.id } } });
      await tx.edge.createMany({
        data: graph.edges.map((e) => ({
          fromId: ids.get(e.from)!,
          toId: ids.get(e.to)!,
          kind: e.kind,
          n: e.n ?? null,
          m: e.m ?? null,
        })),
      });

      const stale = await tx.node.count({
        where: { packId: pack.id, packRef: { notIn: [...ids.keys()] } },
      });
      return { packId: pack.id, nodes: graph.nodes.length, edges: graph.edges.length, stale };
    },
    { timeout: 60_000 },
  );
}
