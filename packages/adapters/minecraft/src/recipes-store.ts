// The recipe graph in the database (5.9). The runner writes a complete export of the owner's server as
// the pack's shared recipes and tags, gives each item the recipe the builds library shows, then works
// the library's costs out again. Shared game data: written with the owner connection only.
import { Prisma, type Db } from "@questline/db";
import { refreshBuilds } from "./builds-store";
import { bestRecipe, byOutput, tagsBySet, type ExportRecipe, type ExportTag } from "./recipes";

const CHUNK = 2000;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

export type ApplyResult = {
  recipes: number;
  tags: number;
  /** Items whose shown recipe now comes from the export. */
  items: number;
  /** Items the export makes no recipe for: their recipe read from files is dropped. */
  dropped: number;
  /** Builds whose costs were worked out again. */
  builds: number;
};

/**
 * Replaces a pack's recipe graph with an export. Every item's shown recipe follows the export: the best
 * exported recipe when it lists its inputs, the one read from files when the export lists none, and no
 * recipe when the server loads none for it (the pack's scripts removed it). Safe to run again.
 */
export async function applyRecipeExport(
  db: Db,
  packId: string,
  e: { recipes: ExportRecipe[]; tags: ExportTag[] },
): Promise<ApplyResult> {
  const bySet = tagsBySet(e.tags);
  const outputs = byOutput(e.recipes);
  const chosen: { item: string; recipe: string }[] = [];
  const withoutInputs: string[] = [];
  for (const [item, list] of outputs) {
    const best = bestRecipe(item, list, bySet);
    if (best) chosen.push({ item, recipe: JSON.stringify(best) });
    else withoutInputs.push(item);
  }
  const made = [...outputs.keys()];

  const dropped = await db.$transaction(
    async (tx) => {
      await tx.packRecipe.deleteMany({ where: { packId } });
      for (let i = 0; i < e.recipes.length; i += CHUNK)
        await tx.packRecipe.createMany({
          data: e.recipes.slice(i, i + CHUNK).map((r) => ({
            packId,
            recipe: r.id,
            type: r.type,
            output: r.output,
            count: r.count,
            ingredients: json(r.ingredients),
          })),
          skipDuplicates: true,
        });
      await tx.packTag.deleteMany({ where: { packId } });
      for (let i = 0; i < e.tags.length; i += CHUNK)
        await tx.packTag.createMany({
          data: e.tags
            .slice(i, i + CHUNK)
            .map((t) => ({ packId, tag: t.tag, items: json(t.items) })),
          skipDuplicates: true,
        });
      // Items the export makes that the files did not list.
      for (let i = 0; i < made.length; i += CHUNK)
        await tx.packItem.createMany({
          data: made.slice(i, i + CHUNK).map((item) => ({ packId, item })),
          skipDuplicates: true,
        });
      for (let i = 0; i < chosen.length; i += CHUNK) {
        const part = chosen.slice(i, i + CHUNK);
        await tx.$executeRaw`
          UPDATE "PackItem" AS p SET "recipe" = u.recipe::jsonb, "scripted" = false
          FROM unnest(${part.map((c) => c.item)}::text[], ${part.map((c) => c.recipe)}::text[]) AS u(item, recipe)
          WHERE p."packId" = ${packId} AND p."item" = u.item`;
      }
      // Made by the server, but no recipe lists its inputs: the files' recipe stays, now known current.
      for (let i = 0; i < withoutInputs.length; i += CHUNK)
        await tx.packItem.updateMany({
          where: { packId, item: { in: withoutInputs.slice(i, i + CHUNK) } },
          data: { scripted: false },
        });
      // Not made by any recipe the server loads: the recipe read from files is gone in game.
      return tx.$executeRaw`
        UPDATE "PackItem" SET "recipe" = NULL, "scripted" = false
        WHERE "packId" = ${packId} AND "recipe" IS NOT NULL
          AND NOT ("item" = ANY(${made}::text[]))`;
    },
    { timeout: 600_000 },
  );
  const builds = await refreshBuilds(db, packId);
  return { recipes: e.recipes.length, tags: e.tags.length, items: chosen.length, dropped, builds };
}

/** How a pack's recipes are known: how many came from the server's export. 0 before any export. */
export const exportedRecipes = (db: Pick<Db, "packRecipe">, packId: string) =>
  db.packRecipe.count({ where: { packId } });
