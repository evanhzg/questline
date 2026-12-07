// A player's MW4 camo state. The camos come from the knowledge pack loaded into Node; what a player
// has is a Progress row per camo, scoped by account.
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import {
  affected,
  buildGraph,
  countTarget,
  MODES,
  PACK_VERSION,
  type Graph,
  type Mode,
} from "@questline/mw4";

const camoRef = z.string().max(100);
const markInput = z.object({ ref: camoRef, done: z.boolean() }).strict();
const countInput = z
  .object({
    ref: camoRef,
    mode: z.enum(MODES),
    delta: z
      .number()
      .int()
      .min(-10)
      .max(10)
      .refine((d) => d !== 0),
  })
  .strict();
/** Either a mark (done or not) or a step of a challenge's counter. */
export const camoInput = z.union([markInput, countInput]);

export type Counts = Record<string, Partial<Record<Mode, number>>>;

let cached: Graph | undefined;
const graph = () => (cached ??= buildGraph());

const inPack = { pack: { gameKey: "mw4", version: PACK_VERSION } };

/** The pack references the player has, and their challenge counts. */
export const camoState = (db: Db, accountId: string) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.progress.findMany({
      where: { accountId, node: inPack },
      select: { state: true, counts: true, node: { select: { packRef: true } } },
    });
    const done: string[] = [];
    const counts: Counts = {};
    for (const r of rows) {
      if (r.state === "done") done.push(r.node.packRef);
      const c = r.counts as Counts[string];
      if (Object.keys(c).length) counts[r.node.packRef] = c;
    }
    return { done, counts };
  });

/** Whether the pack has been loaded into this database (`pack:load`). */
export const packLoaded = async (db: Db) => (await db.node.count({ where: inPack })) > 0;

export type Tx = Parameters<Parameters<typeof asAccount>[2]>[0];
/** Who changed a camo: the player by hand, or a screen reading they applied. */
export type CamoSource = "manual" | "ocr";

/** Writes a mark and what the ladder implies. Null if it cannot be marked or the pack is not loaded. */
export async function mark(
  tx: Tx,
  accountId: string,
  ref: string,
  done: boolean,
  source: CamoSource = "manual",
) {
  const refs = affected(graph(), ref, done);
  if (!refs.length) return null;
  const nodes = await tx.node.findMany({
    where: { ...inPack, packRef: { in: refs } },
    select: { id: true },
  });
  if (nodes.length !== refs.length) return null;
  const ids = nodes.map((n) => n.id);
  const state = done ? "done" : "open";
  if (done) {
    await tx.progress.createMany({
      data: ids.map((nodeId) => ({ accountId, nodeId, state, source })),
      skipDuplicates: true,
    });
  }
  // Undoing keeps the row, and with it any counter.
  await tx.progress.updateMany({
    where: { accountId, nodeId: { in: ids }, state: { not: state } },
    data: { state, source },
  });
  return ids;
}

/** Marks a camo done or not. Returns the node ids that changed, or null. */
export const setCamo = (db: Db, accountId: string, input: z.infer<typeof markInput>) =>
  asAccount(db, accountId, (tx) => mark(tx, accountId, input.ref, input.done));

/**
 * Adds to a challenge's counter in one mode. Counting up to the target marks the camo done, with its
 * ladder. Returns the node ids that changed, or null if that camo has no counter in that mode.
 */
export async function addCount(
  db: Db,
  accountId: string,
  { ref, mode, delta }: z.infer<typeof countInput>,
): Promise<string[] | null> {
  const target = countTarget(
    graph().nodes.find((n) => n.ref === ref),
    mode,
  );
  if (!target) return null;
  return asAccount(db, accountId, async (tx) => {
    const node = await tx.node.findFirst({
      where: { ...inPack, packRef: ref },
      select: { id: true },
    });
    if (!node) return null;
    await tx.progress.createMany({
      data: [{ accountId, nodeId: node.id, state: "open", source: "manual" }],
      skipDuplicates: true,
    });
    // One statement, so two screens counting at once both count.
    const [row] = await tx.$queryRaw<{ count: number }[]>`
      UPDATE "Progress" SET
        "counts" = jsonb_set("counts", ARRAY[${mode}::text], to_jsonb(
          LEAST(${target}::int, GREATEST(0, COALESCE(("counts"->>${mode}::text)::int, 0) + ${delta}::int))
        )),
        "source" = 'manual',
        "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "accountId" = ${accountId} AND "nodeId" = ${node.id}
      RETURNING ("counts"->>${mode}::text)::int AS "count"`;
    if (delta > 0 && row!.count >= target) return mark(tx, accountId, ref, true);
    return [node.id];
  });
}

/**
 * Sets a challenge's counter in one mode to a value read from the game, within zero and the target.
 * Reaching the target marks the camo done, with its ladder; a lower value never unmarks it.
 * Returns the node ids that changed, or null if that camo has no counter in that mode.
 */
export async function setCount(
  tx: Tx,
  accountId: string,
  ref: string,
  mode: Mode,
  count: number,
  source: CamoSource,
): Promise<string[] | null> {
  const target = countTarget(
    graph().nodes.find((n) => n.ref === ref),
    mode,
  );
  if (!target) return null;
  const node = await tx.node.findFirst({
    where: { ...inPack, packRef: ref },
    select: { id: true },
  });
  if (!node) return null;
  const value = Math.min(target, Math.max(0, Math.trunc(count)));
  await tx.progress.createMany({
    data: [{ accountId, nodeId: node.id, state: "open", source }],
    skipDuplicates: true,
  });
  await tx.$executeRaw`
    UPDATE "Progress" SET
      "counts" = jsonb_set("counts", ARRAY[${mode}::text], to_jsonb(${value}::int)),
      "source" = ${source},
      "updatedAt" = (now() AT TIME ZONE 'UTC')
    WHERE "accountId" = ${accountId} AND "nodeId" = ${node.id}`;
  if (value >= target) return mark(tx, accountId, ref, true, source);
  return [node.id];
}
