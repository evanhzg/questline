import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { openJar } from "./jar";
import { hasMods, ItemIndexBuilder, langNames, parseRecipe, readPackItems } from "./items";

/** A zip with the given files, the first stored and the rest deflated, as jars are. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const raw = Buffer.from(text, "utf8");
    const method = i === 0 ? 0 : 8;
    const data = method ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  });
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const tmp = mkdtempSync(join(tmpdir(), "ql-items-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const SHAPED = JSON.stringify({
  type: "minecraft:crafting_shaped",
  key: {
    A: { tag: "mekanism:alloys/basic" },
    I: { tag: "c:ingots/iron" },
    X: { item: "mekanism:steel_casing" },
  },
  pattern: ["AIA", "IXI", "AIA"],
  result: { count: 1, id: "mekanism:enrichment_chamber" },
});

describe("jar reader", () => {
  it("lists entries and reads stored and deflated ones", () => {
    const path = join(tmp, "a.jar");
    writeFileSync(
      path,
      zip({ "META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n", "data/x/recipe/y.json": SHAPED }),
    );
    const jar = openJar(path);
    try {
      expect(jar.entries.map((e) => e.name)).toEqual([
        "META-INF/MANIFEST.MF",
        "data/x/recipe/y.json",
      ]);
      expect(jar.text(jar.entries[0]!)).toBe("Manifest-Version: 1.0\n");
      expect(jar.text(jar.entries[1]!)).toBe(SHAPED);
    } finally {
      jar.close();
    }
  });

  it("refuses a file that is not a zip", () => {
    const path = join(tmp, "bad.jar");
    writeFileSync(path, "not a zip at all, just text that is long enough to scan");
    expect(() => openJar(path)).toThrow("not a zip file");
  });
});

describe("recipes", () => {
  it("counts each key of a shaped recipe", () => {
    expect(parseRecipe(SHAPED)).toEqual({
      output: "mekanism:enrichment_chamber",
      recipe: {
        type: "minecraft:crafting_shaped",
        count: 1,
        ingredients: [
          { tag: "mekanism:alloys/basic", count: 4 },
          { tag: "c:ingots/iron", count: 4 },
          { item: "mekanism:steel_casing", count: 1 },
        ],
      },
    });
  });

  it("reads a mod's own patterned type as shaped", () => {
    const r = parseRecipe(
      JSON.stringify({
        type: "mekanism:mek_data",
        key: { C: { tag: "c:circuits/elite" } },
        pattern: ["C C"],
        result: { id: "mekanism:digital_miner" },
      }),
    );
    expect(r?.recipe.ingredients).toEqual([{ tag: "c:circuits/elite", count: 2 }]);
  });

  it("adds up a shapeless recipe and reads wrapped inputs and string results", () => {
    expect(
      parseRecipe(
        JSON.stringify({
          type: "minecraft:crafting_shapeless",
          ingredients: [
            { item: "minecraft:stick" },
            { item: "minecraft:stick" },
            [{ tag: "c:gems/diamond" }],
          ],
          result: { id: "x:wand", count: 2 },
        }),
      )?.recipe,
    ).toEqual({
      type: "minecraft:crafting_shapeless",
      count: 2,
      ingredients: [
        { item: "minecraft:stick", count: 2 },
        { tag: "c:gems/diamond", count: 1 },
      ],
    });
    expect(
      parseRecipe(
        JSON.stringify({
          type: "mekanism:enriching",
          input: { ingredient: { tag: "c:ores/osmium" }, count: 1 },
          output: { id: "mekanism:dust_osmium", count: 2 },
        }),
      ),
    ).toEqual({
      output: "mekanism:dust_osmium",
      recipe: {
        type: "mekanism:enriching",
        count: 2,
        ingredients: [{ tag: "c:ores/osmium", count: 1 }],
      },
    });
  });

  it("skips a recipe for a mod the pack does not have, and what it cannot read", () => {
    const withCondition = JSON.stringify({
      ...JSON.parse(SHAPED),
      "neoforge:conditions": [{ type: "neoforge:mod_loaded", modid: "absent" }],
    });
    expect(parseRecipe(withCondition, (m) => m !== "absent")).toBeNull();
    expect(parseRecipe(withCondition, () => true)).not.toBeNull();
    expect(parseRecipe("{ broken")).toBeNull();
    expect(parseRecipe(JSON.stringify({ type: "x:special" }))).toBeNull();
  });
});

describe("names", () => {
  it("reads item and block names, the item's winning", () => {
    const names = langNames(
      JSON.stringify({
        "block.mekanism.enrichment_chamber": "Enrichment Chamber",
        "item.x.thing": "Thing",
        "block.x.thing": "Thing Block",
        "tooltip.x.thing": "ignored",
      }),
    );
    expect(Object.fromEntries(names)).toEqual({
      "mekanism:enrichment_chamber": "Enrichment Chamber",
      "x:thing": "Thing",
    });
  });
});

describe("the index", () => {
  it("prefers a crafting-table recipe from the item's own mod, and lets the pack's file replace it", () => {
    const b = new ItemIndexBuilder();
    const machine = { type: "x:press", count: 1, ingredients: [{ item: "a:b", count: 1 }] };
    const crafted = {
      type: "minecraft:crafting_shaped",
      count: 1,
      ingredients: [{ item: "a:c", count: 3 }],
    };
    b.addRecipe("data/other/recipe/m.json", { output: "a:thing", recipe: machine });
    b.addRecipe("data/a/recipe/thing.json", { output: "a:thing", recipe: crafted });
    b.addRecipe("data/other/recipe/n.json", { output: "a:thing", recipe: machine });
    expect(b.build().items.get("a:thing")?.recipe).toEqual(crafted);
    const pack = { ...crafted, ingredients: [{ item: "a:d", count: 1 }] };
    b.addRecipe("data/a/recipe/thing.json", { output: "a:thing", recipe: pack }, true);
    const ix = b.build();
    expect(ix.items.get("a:thing")?.recipe).toEqual(pack);
    // Ingredients are items of the pack too.
    expect(ix.items.has("a:c")).toBe(true);
  });

  it("marks the items the scripts name", () => {
    const b = new ItemIndexBuilder();
    b.addItem("a:x");
    b.addItem("a:y");
    b.markScripted([`event.remove({ output: 'a:x' })`]);
    const ix = b.build();
    expect(ix.items.get("a:x")?.scripted).toBe(true);
    expect(ix.items.get("a:y")?.scripted).toBeUndefined();
    expect(ix.counts.scripted).toBe(1);
  });

  it("reads a pack folder: jars, then KubeJS data and names over them", () => {
    const pack = join(tmp, "pack");
    mkdirSync(join(pack, "mods"), { recursive: true });
    writeFileSync(
      join(pack, "mods", "mekanism.jar"),
      zip({
        "META-INF/neoforge.mods.toml": '[[mods]]\nmodId="mekanism"\n',
        "assets/mekanism/models/item/enrichment_chamber.json": "{}",
        "assets/mekanism/lang/en_us.json": JSON.stringify({
          "block.mekanism.enrichment_chamber": "Enrichment Chamber",
        }),
        "data/mekanism/recipe/enrichment_chamber.json": SHAPED,
        "data/mekanism/recipe/needs_absent.json": JSON.stringify({
          ...JSON.parse(SHAPED),
          result: { id: "mekanism:other" },
          "neoforge:conditions": [{ type: "neoforge:mod_loaded", modid: "absent" }],
        }),
      }),
    );
    writeFileSync(
      join(pack, "mods", "broken.jar"),
      "nope, not a jar, long enough to be scanned for an end",
    );
    mkdirSync(join(pack, "kubejs", "data", "mekanism", "recipe"), { recursive: true });
    writeFileSync(
      join(pack, "kubejs", "data", "mekanism", "recipe", "enrichment_chamber.json"),
      JSON.stringify({ ...JSON.parse(SHAPED), pattern: ["X"] }),
    );
    mkdirSync(join(pack, "kubejs", "server_scripts"), { recursive: true });
    writeFileSync(
      join(pack, "kubejs", "server_scripts", "r.js"),
      `event.replaceInput({ output: "mekanism:enrichment_chamber" })`,
    );
    expect(hasMods(pack)).toBe(true);
    const ix = readPackItems(pack);
    expect(ix.counts.jars).toBe(1);
    expect(ix.counts.unread).toBe(1);
    const it = ix.items.get("mekanism:enrichment_chamber");
    expect(it?.name).toBe("Enrichment Chamber");
    expect(it?.scripted).toBe(true);
    expect(it?.recipe?.ingredients).toEqual([{ item: "mekanism:steel_casing", count: 1 }]);
    expect(ix.items.has("mekanism:other")).toBe(false);
  });
});
