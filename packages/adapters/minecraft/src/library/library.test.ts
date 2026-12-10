import { describe, expect, it } from "vitest";
import { BUILD_KINDS, BUILD_LIMITS } from "../builds";
import { checkStructure, materials } from "../structure";
import { CLASSICS, classicModel, stepFor } from "./classics";
import { ae2Part, Draft } from "./draft";
import { FOUND, foundModel, libraryModel } from "./found";
import { autoModel, MODEL_KEYS, modelFor } from "./models";

describe("Draft", () => {
  it("draws boxes, shells and lines, and shrinks to its blocks", () => {
    const s = new Draft()
      .shell([0, 0, 0], [2, 2, 2], "minecraft:stone")
      .line([3, 1, 1], [5, 1, 1], ae2Part("ae2:fluix_glass_cable"))
      .structure();
    expect(s.size).toEqual([6, 3, 3]);
    expect(s.blocks).toHaveLength(26 + 3);
    // An AE2 part is drawn as the cable bus and counted as itself.
    expect(materials(s)).toContainEqual({ item: "ae2:fluix_glass_cable", count: 3 });
  });

  it("starts anywhere: negative positions move to 0", () => {
    const s = new Draft()
      .set(-3, -2, -1, "minecraft:dirt")
      .set(0, 0, 0, "minecraft:dirt")
      .structure();
    expect(s.size).toEqual([4, 3, 2]);
  });
});

describe("drawn models", () => {
  it.each(MODEL_KEYS)("%s passes the structure checks", (key) => {
    const s = modelFor(key)!;
    expect("error" in checkStructure(s)).toBe(false);
    expect(s.blocks.length).toBeGreaterThan(1);
  });

  it("has none for a key it does not know", () => {
    expect(modelFor("nope")).toBeNull();
  });
});

describe("autoModel", () => {
  const isBlock = (id: string) => !id.endsWith("_upgrade");
  it("puts the machines in a row, the connectors behind, the ends around", () => {
    const s = autoModel(
      [
        { item: "mekanism:enrichment_chamber", count: 2 },
        { item: "mekanism:basic_universal_cable", count: 4 },
        { item: "minecraft:chest", count: 1 },
        { item: "mekanism:speed_upgrade", count: 8 },
      ],
      isBlock,
    )!;
    const m = new Map(materials(s).map((x) => [x.item, x.count]));
    expect(m.get("mekanism:enrichment_chamber")).toBe(2);
    expect(m.get("mekanism:basic_universal_cable")).toBe(3);
    expect(m.get("minecraft:chest")).toBe(1);
    expect(m.has("mekanism:speed_upgrade")).toBe(false);
  });

  it("judges a connector by the block's own name, not its mod's", () => {
    const s = autoModel([{ item: "productivebees:centrifuge", count: 1 }], isBlock);
    expect(s?.blocks).toHaveLength(1);
  });

  it("is null without a machine that is a block", () => {
    expect(autoModel([{ item: "mekanism:speed_upgrade", count: 1 }], isBlock)).toBeNull();
  });
});

describe("found models", () => {
  it.each(FOUND)("%s passes the checks and names its source", (name) => {
    const s = foundModel(name);
    expect(s.credit?.url).toMatch(/^https:\/\/github\.com\//);
    expect(s.credit?.licence).toMatch(/^(LGPL-3\.0|MIT|Apache-2\.0|CC0-1\.0)$/);
  });

  it("win over a drawn model for the same build", () => {
    const key = FOUND.find((k) => MODEL_KEYS.includes(k))!;
    expect(libraryModel(key, [], () => true)?.how).toBe("found");
  });

  it("uses the drawn model, then the parts", () => {
    expect(libraryModel("powah-energizing-station", [], () => true)?.how).toBe("drawn");
    expect(libraryModel("x-y", [{ item: "a:machine", count: 1 }], () => true)?.how).toBe("auto");
  });
});

describe("classics", () => {
  it.each(CLASSICS.map((c) => [c.key, c] as const))("%s is a sound library build", (_k, c) => {
    expect(c.key).toMatch(/^classic-[a-z0-9-]+$/);
    expect(c.key.length).toBeLessThanOrEqual(BUILD_LIMITS.key);
    expect(BUILD_KINDS).toContain(c.kind);
    expect(c.title.length).toBeGreaterThanOrEqual(BUILD_LIMITS.title[0]);
    expect(c.title.length).toBeLessThanOrEqual(BUILD_LIMITS.title[1]);
    expect(c.summary.length).toBeLessThanOrEqual(BUILD_LIMITS.summary);
    expect(c.steps.length).toBeGreaterThanOrEqual(BUILD_LIMITS.steps[0]);
    expect(c.steps.length).toBeLessThanOrEqual(BUILD_LIMITS.steps[1]);
    for (const s of c.steps) expect(s.length).toBeLessThanOrEqual(BUILD_LIMITS.stepText);
    expect(c.machines.length).toBeGreaterThan(0);
    expect(c.machines.length).toBeLessThanOrEqual(BUILD_LIMITS.machines);
    expect(c.materials.length).toBeLessThanOrEqual(BUILD_LIMITS.materials);
    expect(c.match.length).toBeGreaterThan(0);
    const s = classicModel(c, foundModel);
    expect("error" in checkStructure(s)).toBe(false);
  });

  it("have keys of their own", () => {
    const keys = CLASSICS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(MODEL_KEYS).not.toContain(k);
  });
});

describe("stepFor", () => {
  const chapters = [
    {
      id: "b",
      position: 1,
      steps: [
        { id: "b1", title: "Iron Golems" },
        { id: "b2", title: "Cobblestone" },
      ],
    },
    {
      id: "a",
      position: 0,
      steps: [
        { id: "a1", title: "Getting started" },
        { id: "a2", title: "Stone tools" },
      ],
    },
  ];
  it("takes the earliest step with the first word that fits", () => {
    expect(stepFor(["cobblestone", "stone"], chapters)).toEqual({ chapter: "b", step: "b2" });
    expect(stepFor(["stone"], chapters)).toEqual({ chapter: "a", step: "a2" });
  });
  it("matches whole words only", () => {
    expect(stepFor(["start"], chapters)).toEqual({ chapter: "a", step: "a1" });
    expect(stepFor(["golem"], chapters)).toEqual({ chapter: "a", step: "a1" });
  });
  it("falls back to the first step, or null with no walkthrough", () => {
    expect(stepFor(["zzz"], chapters)).toEqual({ chapter: "a", step: "a1" });
    expect(stepFor(["zzz"], [])).toBeNull();
  });
});
