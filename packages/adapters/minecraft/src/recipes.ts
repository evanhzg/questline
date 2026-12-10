// The recipe graph from Questline Link's export (5.9): every recipe and item tag as the server loads
// them, after the pack's KubeJS changes, which the pack's files alone cannot tell (5.8 marks those items
// "may differ"). The mod sends it in parts; the runner joins a complete export and writes it as the
// pack's shared recipe graph, and gives each item the recipe the builds library shows. Pure: no database.
import type { Ingredient, ItemRecipe } from "./items";

/**
 * One input of a recipe: the items that fit it (the first shown), the tag it names when it is one, and
 * how many are needed.
 */
export type ExportIngredient = { items: string[]; tag?: string; count: number };

export type ExportRecipe = {
  /** The recipe's id. */
  id: string;
  type: string;
  output: string;
  count: number;
  /** Empty for a recipe type whose inputs the game does not list (some machines keep their own). */
  ingredients: ExportIngredient[];
};

export type ExportTag = { tag: string; items: string[] };

/** One part of an export, as the mod sends it and Questline keeps it. */
export type ExportPart = {
  exportId: string;
  fingerprint: string;
  packVersion?: string;
  part: number;
  parts: number;
  recipes: ExportRecipe[];
  tags: ExportTag[];
};

export const EXPORT_LIMITS = {
  parts: 400,
  recipesPerPart: 5_000,
  tagsPerPart: 5_000,
  ingredients: 81,
  itemsPerIngredient: 64,
  itemsPerTag: 20_000,
};

export const MC_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

const CRAFTING = new Set(["minecraft:crafting_shaped", "minecraft:crafting_shapeless"]);

/** A key for a set of items, to find the tag that holds exactly those items. */
const setKey = (items: string[]) => [...new Set(items)].sort().join(" ");

/** Tags by the items they hold, the shortest name first when two hold the same items. */
export function tagsBySet(tags: ExportTag[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of [...tags].sort(
    (a, b) => a.tag.length - b.tag.length || a.tag.localeCompare(b.tag),
  )) {
    if (t.items.length < 2) continue;
    const k = setKey(t.items);
    if (!out.has(k)) out.set(k, t.tag);
  }
  return out;
}

/** An export input as the builds library shows it: one item, or the tag that holds exactly its items. */
export function asIngredient(i: ExportIngredient, bySet: Map<string, string>): Ingredient {
  if (i.tag) return { tag: i.tag, count: i.count };
  if (i.items.length > 1) {
    const tag = bySet.get(setKey(i.items));
    if (tag) return { tag, count: i.count };
  }
  return { item: i.items[0]!, count: i.count };
}

/**
 * The recipe an item's page shows, from the export: a crafting-table recipe first, then one from the
 * item's own mod, then the one with the fewest inputs. Recipes that list no inputs are not chosen.
 */
export function bestRecipe(
  output: string,
  recipes: ExportRecipe[],
  bySet: Map<string, string>,
): ItemRecipe | null {
  const mod = output.split(":")[0];
  const score = (r: ExportRecipe) =>
    (CRAFTING.has(r.type) ? 4 : 0) + (r.id.split(":")[0] === mod ? 2 : 0);
  const usable = recipes.filter((r) => r.ingredients.length > 0);
  if (!usable.length) return null;
  const best = [...usable].sort(
    (a, b) =>
      score(b) - score(a) ||
      a.ingredients.length - b.ingredients.length ||
      a.id.localeCompare(b.id),
  )[0]!;
  return {
    type: best.type,
    count: best.count,
    ingredients: best.ingredients.map((i) => asIngredient(i, bySet)),
    source: "export",
  };
}

/** Joins the parts of one export, dropping what does not read as ids. Null while parts are missing. */
export function joinExport(parts: ExportPart[]): {
  fingerprint: string;
  packVersion?: string;
  recipes: ExportRecipe[];
  tags: ExportTag[];
} | null {
  if (!parts.length) return null;
  const total = parts[0]!.parts;
  const have = new Set(parts.map((p) => p.part));
  for (let i = 0; i < total; i++) if (!have.has(i)) return null;
  const recipes = new Map<string, ExportRecipe>();
  const tags = new Map<string, ExportTag>();
  for (const p of [...parts].sort((a, b) => a.part - b.part)) {
    for (const r of p.recipes ?? []) {
      if (!MC_ID.test(r.id) || !MC_ID.test(r.output) || !MC_ID.test(r.type)) continue;
      const ingredients = (r.ingredients ?? [])
        .map((i) => ({
          items: (i.items ?? []).filter((x) => MC_ID.test(x)),
          ...(i.tag && MC_ID.test(i.tag) ? { tag: i.tag } : {}),
          count: i.count,
        }))
        .filter((i) => i.items.length > 0 && Number.isInteger(i.count) && i.count > 0);
      recipes.set(r.id, { ...r, count: Math.max(1, Math.trunc(r.count) || 1), ingredients });
    }
    for (const t of p.tags ?? []) {
      if (!MC_ID.test(t.tag)) continue;
      tags.set(t.tag, { tag: t.tag, items: (t.items ?? []).filter((x) => MC_ID.test(x)) });
    }
  }
  return {
    fingerprint: parts[0]!.fingerprint,
    ...(parts[0]!.packVersion ? { packVersion: parts[0]!.packVersion } : {}),
    recipes: [...recipes.values()],
    tags: [...tags.values()],
  };
}

/** Recipes by what they make. */
export function byOutput(recipes: ExportRecipe[]): Map<string, ExportRecipe[]> {
  const out = new Map<string, ExportRecipe[]>();
  for (const r of recipes) {
    const list = out.get(r.output);
    if (list) list.push(r);
    else out.set(r.output, [r]);
  }
  return out;
}
