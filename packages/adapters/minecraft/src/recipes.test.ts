import { describe, expect, it } from "vitest";
import {
  asIngredient,
  bestRecipe,
  byOutput,
  joinExport,
  tagsBySet,
  type ExportPart,
} from "./recipes";

const part = (p: Partial<ExportPart> & Pick<ExportPart, "part" | "parts">): ExportPart => ({
  exportId: "abcdef0123456789",
  fingerprint: "0".repeat(64),
  recipes: [],
  tags: [],
  ...p,
});

describe("the server's recipe export", () => {
  it("joins the parts once all are in, and drops what is not an id", () => {
    const a = part({
      part: 0,
      parts: 2,
      recipes: [
        {
          id: "mekanism:steel_casing",
          type: "minecraft:crafting_shaped",
          output: "mekanism:steel_casing",
          count: 1,
          ingredients: [
            { items: ["mekanism:ingot_steel"], tag: "c:ingots/steel", count: 4 },
            { items: ["Not An Id"], count: 1 },
          ],
        },
        { id: "bad id", type: "x:y", output: "x:z", count: 1, ingredients: [] },
      ],
    });
    const b = part({
      part: 1,
      parts: 2,
      tags: [{ tag: "c:ingots/steel", items: ["mekanism:ingot_steel"] }],
    });
    expect(joinExport([a])).toBeNull();
    const j = joinExport([b, a])!;
    expect(j.recipes).toEqual([
      {
        id: "mekanism:steel_casing",
        type: "minecraft:crafting_shaped",
        output: "mekanism:steel_casing",
        count: 1,
        ingredients: [{ items: ["mekanism:ingot_steel"], tag: "c:ingots/steel", count: 4 }],
      },
    ]);
    expect(j.tags).toHaveLength(1);
  });

  it("shows a tag when the input names one or holds exactly its items", () => {
    const bySet = tagsBySet([
      { tag: "c:ingots/iron", items: ["minecraft:iron_ingot", "modern:iron_ingot"] },
      { tag: "minecraft:planks", items: ["minecraft:oak_planks", "minecraft:birch_planks"] },
      { tag: "c:planks/all", items: ["minecraft:birch_planks", "minecraft:oak_planks"] },
    ]);
    expect(
      asIngredient({ items: ["minecraft:stick"], tag: "c:rods/wooden", count: 2 }, bySet),
    ).toEqual({
      tag: "c:rods/wooden",
      count: 2,
    });
    expect(
      asIngredient({ items: ["minecraft:oak_planks", "minecraft:birch_planks"], count: 1 }, bySet),
    ).toEqual({ tag: "c:planks/all", count: 1 });
    expect(
      asIngredient({ items: ["minecraft:stone", "minecraft:granite"], count: 3 }, bySet),
    ).toEqual({
      item: "minecraft:stone",
      count: 3,
    });
  });

  it("picks a crafting-table recipe, then the item's own mod, then the fewest inputs", () => {
    const r = (id: string, type: string, n: number) => ({
      id,
      type,
      output: "mekanism:steel_casing",
      count: 1,
      ingredients: Array.from({ length: n }, (_, i) => ({ items: [`x:i${i}`], count: 1 })),
    });
    const list = [
      r("other:casing_press", "other:press", 1),
      r("mekanism:casing_alt", "mekanism:enriching", 1),
      r("kubejs:casing", "minecraft:crafting_shaped", 3),
      r("other:nothing", "minecraft:crafting_shaped", 0),
    ];
    const best = bestRecipe("mekanism:steel_casing", list, new Map())!;
    expect(best).toMatchObject({ type: "minecraft:crafting_shaped", source: "export" });
    expect(best.ingredients).toHaveLength(3);
    expect(bestRecipe("x:y", [r("a:b", "minecraft:crafting_shaped", 0)], new Map())).toBeNull();
    expect(byOutput(list).get("mekanism:steel_casing")).toHaveLength(4);
  });
});
