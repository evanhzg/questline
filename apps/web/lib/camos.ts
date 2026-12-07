// A player's MW4 camo state. The camos come from the knowledge pack loaded into Node; what a player
// has is a Progress row per camo, scoped by account.
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import { affected, buildGraph, PACK_VERSION, type Graph } from "@questline/mw4";

export const camoInput = z.object({ ref: z.string().max(100), done: z.boolean() }).strict();

let cached: Graph | undefined;
const graph = () => (cached ??= buildGraph());

const inPack = { pack: { gameKey: "mw4", version: PACK_VERSION } };

/** The pack references the player has. */
export const doneCamos = (db: Db, accountId: string) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.progress.findMany({
      where: { accountId, state: "done", node: inPack },
      select: { node: { select: { packRef: true } } },
    });
    return rows.map((r) => r.node.packRef);
  });

/** Whether the pack has been loaded into this database (`pack:load`). */
export const packLoaded = async (db: Db) => (await db.node.count({ where: inPack })) > 0;

/**
 * Marks a camo done or not, with what the ladder implies. Returns the node ids that changed, or null
 * if the reference cannot be marked or the pack is not loaded.
 */
export async function setCamo(
  db: Db,
  accountId: string,
  input: z.infer<typeof camoInput>,
): Promise<string[] | null> {
  const refs = affected(graph(), input.ref, input.done);
  if (!refs.length) return null;
  return asAccount(db, accountId, async (tx) => {
    const nodes = await tx.node.findMany({
      where: { ...inPack, packRef: { in: refs } },
      select: { id: true },
    });
    if (nodes.length !== refs.length) return null;
    const ids = nodes.map((n) => n.id);
    const state = input.done ? "done" : "open";
    if (input.done) {
      await tx.progress.createMany({
        data: ids.map((nodeId) => ({ accountId, nodeId, state, source: "manual" })),
        skipDuplicates: true,
      });
    }
    // Undoing keeps the row, and with it any counter.
    await tx.progress.updateMany({
      where: { accountId, nodeId: { in: ids }, state: { not: state } },
      data: { state, source: "manual" },
    });
    return ids;
  });
}
