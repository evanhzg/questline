// The pack's items and recipes (5.8), read from its files: each mod's jar (item models, English names,
// recipes) and the pack's own KubeJS data on top, as the game loads a data pack over the mods. What the
// pack's KubeJS scripts change cannot be read without running the game: an item those scripts name is
// marked `scripted`, so a recipe shown for it says it may differ. The exact recipes come later from the
// mod's recipe export (5.9). Files only; nothing of the running game is read.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { humanize } from "./book";
import { openJar } from "./jar";

export type Ingredient = { item?: string; tag?: string; count: number };

export type ItemRecipe = {
  /** The recipe's type: "minecraft:crafting_shaped", "mekanism:enriching", ... */
  type: string;
  /** How many it makes. */
  count: number;
  ingredients: Ingredient[];
  /** "export": as the server loads it, from Questline Link (5.9). Unset: read from the pack's files. */
  source?: "export";
};

export type PackItem = {
  id: string;
  /** The English name from the mod's language file, when it has one. */
  name?: string;
  /** One recipe that makes it: a crafting-table recipe first, when there is one. */
  recipe?: ItemRecipe;
  /** The pack's KubeJS scripts name it: its recipe may differ in game. */
  scripted?: boolean;
};

export type ItemIndex = {
  items: Map<string, PackItem>;
  counts: {
    jars: number;
    unread: number;
    items: number;
    named: number;
    recipes: number;
    scripted: number;
  };
};

const ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const CRAFTING = new Set(["minecraft:crafting_shaped", "minecraft:crafting_shapeless"]);

/** The item or tag an ingredient names, in the shapes recipes use (1.21 and older ones). */
function ingredientOf(v: unknown, count = 1): Ingredient | null {
  if (typeof v === "string") {
    if (v.startsWith("#")) return ID.test(v.slice(1)) ? { tag: v.slice(1), count } : null;
    return ID.test(v) ? { item: v, count } : null;
  }
  if (Array.isArray(v)) return v.length ? ingredientOf(v[0], count) : null; // one of several: the first
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const n = typeof o.count === "number" ? o.count : typeof o.amount === "number" ? o.amount : count;
  if (typeof o.item === "string" && ID.test(o.item)) return { item: o.item, count: n };
  if (typeof o.tag === "string" && ID.test(o.tag)) return { tag: o.tag, count: n };
  if (typeof o.id === "string" && ID.test(o.id)) return { item: o.id, count: n };
  // Wrapped: { ingredient: {...}, count } (Mekanism and others).
  for (const k of ["ingredient", "item", "input"]) if (k in o) return ingredientOf(o[k], n);
  return null;
}

/** What a recipe makes: `result`, `output` or the first of `results`, as an id or an { id, count }. */
function resultOf(r: Record<string, unknown>): { id: string; count: number } | null {
  const raw = r.result ?? r.output ?? (Array.isArray(r.results) ? r.results[0] : undefined);
  if (typeof raw === "string") return ID.test(raw) ? { id: raw, count: 1 } : null;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id : typeof o.item === "string" ? o.item : null;
  if (!id || !ID.test(id)) return null;
  const count = typeof o.count === "number" && o.count > 0 ? o.count : 1;
  return { id, count };
}

/** Adds up the same item or tag named twice. */
function merge(list: Ingredient[]): Ingredient[] {
  const out = new Map<string, Ingredient>();
  for (const i of list) {
    const k = i.item ? `i:${i.item}` : `t:${i.tag}`;
    const have = out.get(k);
    if (have) have.count += i.count;
    else out.set(k, { ...i });
  }
  return [...out.values()];
}

/**
 * A recipe file's output and ingredients, or null when it is not one this reader understands. Shaped
 * recipes count each key in the pattern; other types take the fields that name inputs.
 */
export function parseRecipe(
  text: string,
  modLoaded: (mod: string) => boolean = () => true,
): { output: string; recipe: ItemRecipe } | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || typeof r.type !== "string") return null;
  // NeoForge conditions: a recipe for a mod the pack does not have is not loaded.
  const conditions = r["neoforge:conditions"];
  if (Array.isArray(conditions)) {
    for (const c of conditions as Record<string, unknown>[]) {
      if (c?.type === "neoforge:mod_loaded" && typeof c.modid === "string" && !modLoaded(c.modid))
        return null;
      if (c?.type === "neoforge:false") return null;
    }
  }
  const out = resultOf(r);
  if (!out) return null;
  const ingredients: Ingredient[] = [];
  // Shaped: the vanilla type and the mods' own patterned ones (Mekanism's mek_data, ...).
  if (Array.isArray(r.pattern) && r.key && typeof r.key === "object") {
    const key = r.key as Record<string, unknown>;
    const counts = new Map<string, number>();
    for (const row of r.pattern as unknown[])
      if (typeof row === "string")
        for (const ch of row) if (ch !== " ") counts.set(ch, (counts.get(ch) ?? 0) + 1);
    for (const [ch, n] of counts) {
      const ing = ingredientOf(key[ch], n);
      if (ing) ingredients.push({ ...ing, count: n });
    }
  } else {
    for (const field of [
      "ingredients",
      "inputs",
      "input",
      "ingredient",
      "itemInput",
      "mainInput",
      "extraInput",
      "base",
      "addition",
    ]) {
      const v = r[field];
      if (v === undefined) continue;
      if (Array.isArray(v) && field !== "input" && field !== "ingredient") {
        for (const x of v) {
          const ing = ingredientOf(x);
          if (ing) ingredients.push(ing);
        }
      } else {
        const ing = ingredientOf(v);
        if (ing) ingredients.push(ing);
      }
    }
  }
  if (!ingredients.length) return null;
  return {
    output: out.id,
    recipe: { type: r.type, count: out.count, ingredients: merge(ingredients) },
  };
}

/** Names from a mod's en_us.json: item.<mod>.<path> and block.<mod>.<path>. */
export function langNames(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return out;
  }
  for (const [k, v] of Object.entries(o)) {
    if (typeof v !== "string") continue;
    const m = /^(item|block)\.([a-z0-9_.-]+)\.([a-z0-9_./-]+)$/.exec(k);
    if (!m) continue;
    const id = `${m[2]}:${m[3]!.replace(/\./g, "/")}`;
    // An item's own name wins over its block's.
    if (m[1] === "item" || !out.has(id)) out.set(id, v);
  }
  return out;
}

/** A recipe made at the crafting table beats a machine's, and one from the item's own mod beats another's. */
function better(
  id: string,
  have: { recipe: ItemRecipe; mod: string } | undefined,
  next: ItemRecipe,
  nextMod: string,
): boolean {
  if (!have) return true;
  const own = (t: string, mod: string) =>
    (CRAFTING.has(t) ? 2 : 0) + (mod === id.split(":")[0] ? 1 : 0);
  return own(next.type, nextMod) > own(have.recipe.type, have.mod);
}

/** Builds the index from what the files gave. Pure, for tests and any pack. */
export class ItemIndexBuilder {
  private items = new Map<string, PackItem>();
  private recipeFrom = new Map<string, string>();
  jars = 0;
  unread = 0;

  private item(id: string): PackItem {
    let it = this.items.get(id);
    if (!it) {
      it = { id };
      this.items.set(id, it);
    }
    return it;
  }

  addItem(id: string) {
    if (ID.test(id)) this.item(id);
  }

  addNames(names: Map<string, string>, onlyKnown = false) {
    for (const [id, name] of names) {
      if (onlyKnown && !this.items.has(id)) continue;
      this.item(id).name = name;
    }
  }

  /** A recipe from a file at `path` (data/<mod>/recipe/...); `override` for the pack's own data. */
  addRecipe(path: string, parsed: { output: string; recipe: ItemRecipe }, override = false) {
    const it = this.item(parsed.output);
    for (const i of parsed.recipe.ingredients) if (i.item) this.addItem(i.item);
    const modOf = (p: string) => /^data\/([^/]+)\//.exec(p)?.[1] ?? "";
    const from = this.recipeFrom.get(parsed.output);
    if (override && from === path) {
      it.recipe = parsed.recipe; // the pack replaces the mod's file of the same name
      return;
    }
    const have =
      it.recipe && from !== undefined ? { recipe: it.recipe, mod: modOf(from) } : undefined;
    if (better(parsed.output, have, parsed.recipe, modOf(path))) {
      it.recipe = parsed.recipe;
      this.recipeFrom.set(parsed.output, path);
    }
  }

  markScripted(scripts: string[]) {
    const text = scripts.join("\n");
    for (const it of this.items.values())
      if (text.includes(`'${it.id}'`) || text.includes(`"${it.id}"`)) it.scripted = true;
  }

  build(): ItemIndex {
    const all = [...this.items.values()];
    return {
      items: this.items,
      counts: {
        jars: this.jars,
        unread: this.unread,
        items: all.length,
        named: all.filter((i) => i.name).length,
        recipes: all.filter((i) => i.recipe).length,
        scripted: all.filter((i) => i.scripted).length,
      },
    };
  }
}

const RECIPE = /^data\/[a-z0-9_.-]+\/recipes?\/.+\.json$/;
const ITEM_MODEL = /^assets\/([a-z0-9_.-]+)\/models\/item\/([a-z0-9_.-]+)\.json$/;
const LANG = /^assets\/[a-z0-9_.-]+\/lang\/en_us\.json$/;
const MOD_ID = /^\s*modId\s*=\s*"([^"]+)"/gm;

function filesUnder(dir: string, base = dir): { rel: string; path: string }[] {
  if (!existsSync(dir)) return [];
  const out: { rel: string; path: string }[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, base));
    else out.push({ rel: path.slice(base.length + 1).replace(/\\/g, "/"), path });
  }
  return out;
}

/** Whether a pack folder has mods to read: its `mods/` folder with jars in it. */
export const hasMods = (dir: string) =>
  existsSync(join(dir, "mods")) && readdirSync(join(dir, "mods")).some((f) => f.endsWith(".jar"));

/**
 * Reads the pack's items: every jar in `mods/`, then `kubejs/data` and `kubejs/assets` over them, then
 * marks the items `kubejs/server_scripts` names. A jar that cannot be read is counted and skipped.
 */
export function readPackItems(dir: string): ItemIndex {
  const b = new ItemIndexBuilder();
  const jars = readdirSync(join(dir, "mods"))
    .filter((f) => f.endsWith(".jar"))
    .sort();
  type Pending = { path: string; text: string };
  const recipes: Pending[] = [];
  const mods = new Set<string>(["minecraft", "c", "neoforge"]);
  for (const f of jars) {
    let jar: ReturnType<typeof openJar>;
    try {
      jar = openJar(join(dir, "mods", f));
    } catch {
      b.unread++;
      continue;
    }
    b.jars++;
    try {
      for (const e of jar.entries) {
        if (e.name === "META-INF/neoforge.mods.toml" || e.name === "META-INF/mods.toml") {
          const t = jar.text(e) ?? "";
          for (const m of t.matchAll(MOD_ID)) mods.add(m[1]!);
          continue;
        }
        const model = ITEM_MODEL.exec(e.name);
        if (model) {
          b.addItem(`${model[1]}:${model[2]}`);
          continue;
        }
        if (LANG.test(e.name)) {
          const t = jar.text(e);
          if (t) b.addNames(langNames(t));
          continue;
        }
        if (RECIPE.test(e.name)) {
          const t = jar.text(e);
          if (t) recipes.push({ path: e.name, text: t });
        }
      }
    } catch {
      b.unread++;
    } finally {
      jar.close();
    }
  }
  // Recipes once every mod id is known, so a mod_loaded condition is answered right.
  const loaded = (m: string) => mods.has(m);
  for (const r of recipes) {
    const p = parseRecipe(r.text, loaded);
    if (p) b.addRecipe(r.path, p);
  }
  const kube = join(dir, "kubejs");
  for (const f of filesUnder(join(kube, "data"))) {
    const rel = `data/${f.rel}`;
    if (!RECIPE.test(rel)) continue;
    const p = parseRecipe(readFileSync(f.path, "utf8"), loaded);
    if (p) b.addRecipe(rel, p, true);
  }
  for (const f of filesUnder(join(kube, "assets"))) {
    const rel = `assets/${f.rel}`;
    if (LANG.test(rel)) b.addNames(langNames(readFileSync(f.path, "utf8")));
    const model = ITEM_MODEL.exec(rel);
    if (model) b.addItem(`${model[1]}:${model[2]}`);
  }
  b.markScripted(
    filesUnder(join(kube, "server_scripts"))
      .filter((f) => f.rel.endsWith(".js"))
      .map((f) => readFileSync(f.path, "utf8")),
  );
  return b.build();
}

/** An item's name: the pack's own, else made from its id. */
export const itemName = (index: Pick<ItemIndex, "items">, id: string) =>
  index.items.get(id)?.name ?? humanize(id);
