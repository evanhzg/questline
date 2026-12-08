// A player's GTA 6 state. A checklist line's progress is the `counter` of its Progress row (a line
// marked done counts at least its target); a trophy marked by hand is a row in state "done". The
// 100% figure and the other trophies follow from the pack's rules.
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import { LINES, maxCount, PACK_VERSION, ref, TROPHIES } from "@questline/gta6";
import type { Tx } from "./camos";

const inPack = { pack: { gameKey: "gta6", version: PACK_VERSION } };
const LINE_REF = ref.line("");
const TROPHY_REF = ref.trophy("");
const targets = new Map(LINES.map((l) => [l.id, l.target]));
const lines = new Map(LINES.map((l) => [ref.line(l.id), l]));
const trophyRefs = new Set(TROPHIES.map((t) => ref.trophy(t.id)));

const packRef = z.string().max(100);
const whole = z.number().int().min(-100_000_000).max(100_000_000);

/** A step of a line's counter, its exact value, or a mark on a line or a trophy. */
export const gta6Input = z.union([
  z.object({ ref: packRef, delta: whole.refine((d) => d !== 0) }).strict(),
  z.object({ ref: packRef, count: whole.min(0) }).strict(),
  z.object({ ref: packRef, done: z.boolean() }).strict(),
]);
export type Gta6Input = z.infer<typeof gta6Input>;

export const gta6State = (db: Db, accountId: string) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.progress.findMany({
      where: { accountId, node: inPack },
      select: { state: true, counter: true, node: { select: { packRef: true } } },
    });
    const counters: Record<string, number> = {};
    const trophies: string[] = [];
    for (const { state, counter, node } of rows) {
      const done = state === "done";
      if (node.packRef.startsWith(LINE_REF)) {
        const id = node.packRef.slice(LINE_REF.length);
        const have = done ? Math.max(counter, targets.get(id) ?? 0) : counter;
        if (have > 0) counters[id] = have;
      } else if (done && node.packRef.startsWith(TROPHY_REF)) {
        trophies.push(node.packRef.slice(TROPHY_REF.length));
      }
    }
    return { counters, trophies };
  });

/** Whether the pack has been loaded into this database (`pack:load`). */
export const gta6PackLoaded = async (db: Db) => (await db.node.count({ where: inPack })) > 0;

/**
 * Applies one input. Returns the node id that changed, or null if there is no such line or trophy, or
 * a trophy was given a number.
 */
export const setGta6 = (db: Db, accountId: string, input: Gta6Input): Promise<string | null> =>
  asAccount(db, accountId, (tx) => applyGta6(tx, accountId, input));

/** setGta6 inside a transaction already open, such as a screen reading's; `source` is kept on the row. */
export async function applyGta6(
  tx: Tx,
  accountId: string,
  input: Gta6Input,
  source: "manual" | "ocr" = "manual",
): Promise<string | null> {
  const line = lines.get(input.ref);
  if (!line && !("done" in input && trophyRefs.has(input.ref))) return null;
  {
    const node = await tx.node.findFirst({
      where: { ...inPack, packRef: input.ref },
      select: { id: true },
    });
    if (!node) return null;
    await tx.progress.createMany({
      data: [{ accountId, nodeId: node.id, state: "open", source }],
      skipDuplicates: true,
    });
    const where = { accountId, nodeId: node.id };

    if (!line) {
      const done = "done" in input && input.done;
      await tx.progress.updateMany({
        where,
        data: { state: done ? "done" : "open", source },
      });
    } else if ("delta" in input) {
      const max = maxCount(line);
      // One statement, so two screens counting at once both count. A line marked done starts
      // from at least its target.
      await tx.$executeRaw`
        UPDATE "Progress" AS p SET
          "counter" = n.value,
          "state" = CASE WHEN n.value >= ${line.target}::int THEN 'done' ELSE 'open' END,
          "source" = ${source},
          "updatedAt" = (now() AT TIME ZONE 'UTC')
        FROM (
          SELECT "id", LEAST(${max}::int, GREATEST(0,
            CASE WHEN "state" = 'done' THEN GREATEST("counter", ${line.target}::int) ELSE "counter" END
            + ${input.delta}::int)) AS value
          FROM "Progress"
          WHERE "accountId" = ${accountId} AND "nodeId" = ${node.id}
          FOR UPDATE
        ) AS n
        WHERE p."id" = n."id"`;
    } else if ("count" in input) {
      const counter = Math.min(maxCount(line), input.count);
      await tx.progress.updateMany({
        where,
        data: { counter, state: counter >= line.target ? "done" : "open", source },
      });
    } else if (input.done) {
      // The counter is kept, so undoing a mistaken tap gives back what was counted.
      await tx.progress.updateMany({ where, data: { state: "done", source } });
    } else {
      await tx.progress.updateMany({
        where: { ...where, counter: { gte: line.target } },
        data: { counter: 0 },
      });
      await tx.progress.updateMany({ where, data: { state: "open", source } });
    }
    return node.id;
  }
}
