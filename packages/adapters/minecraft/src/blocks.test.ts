import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBlockLooks } from "./block-files";
import { blockVariants, modelLook, variantFor, type BlockLook } from "./blocks";

describe("modelLook", () => {
  it("knows the common vanilla parents without their files", () => {
    const look = modelLook([
      {
        name: "minecraft:block/furnace",
        json: {
          parent: "minecraft:block/orientable",
          textures: {
            top: "minecraft:block/furnace_top",
            front: "minecraft:block/furnace_front",
            side: "minecraft:block/furnace_side",
          },
        },
      },
      { name: "minecraft:block/orientable", json: null },
    ]);
    expect(look.faces.north).toEqual({ tex: "minecraft:block/furnace_front" });
    expect(look.faces.east).toEqual({ tex: "minecraft:block/furnace_side" });
    expect(look.faces.up).toEqual({ tex: "minecraft:block/furnace_top" });
    expect(look.box).toBeUndefined();
  });

  it("reads elements: the box and the outermost face each way", () => {
    const look = modelLook([
      {
        name: "mod:block/table",
        json: {
          textures: { top: "mod:block/top", leg: "block/oak_log", particle: "#top" },
          elements: [
            {
              from: [0, 12, 0],
              to: [16, 14, 16],
              faces: { up: { texture: "#top" }, down: { texture: "#top" } },
            },
            { from: [1, 0, 1], to: [3, 12, 3], faces: { down: { texture: "#leg", tintindex: 0 } } },
          ],
        },
      },
    ]);
    expect(look.box).toEqual([0, 0, 0, 16, 14, 16]);
    expect(look.faces.up).toEqual({ tex: "mod:block/top" });
    expect(look.faces.down).toEqual({ tex: "minecraft:block/oak_log", tint: true });
    // Sides no element textures take the particle.
    expect(look.faces.north).toEqual({ tex: "mod:block/top" });
  });

  it("draws plants as crossed planes", () => {
    const look = modelLook([
      {
        name: "minecraft:block/poppy",
        json: { parent: "block/cross", textures: { cross: "block/poppy" } },
      },
      { name: "minecraft:block/cross", json: null },
    ]);
    expect(look).toEqual({ faces: { north: { tex: "minecraft:block/poppy" } }, cross: true });
  });

  it("falls back to the particle texture", () => {
    const look = modelLook([
      { name: "minecraft:block/chest", json: { textures: { particle: "block/oak_planks" } } },
    ]);
    expect(look.faces.west).toEqual({ tex: "minecraft:block/oak_planks" });
  });
});

describe("blockstates", () => {
  const look: BlockLook = {
    models: [{ faces: {} }, { faces: {} }],
    variants: [
      { when: { facing: "north", lit: "false" }, m: 0 },
      { when: { facing: "east", lit: "false" }, m: 0, y: 90 },
      { when: { facing: "north", lit: "true" }, m: 1 },
    ],
  };

  it("picks the variant whose properties match", () => {
    expect(variantFor(look, { facing: "east", lit: "false" })?.y).toBe(90);
    expect(variantFor(look, { facing: "north", lit: "true" })?.m).toBe(1);
    // A state with properties the variants do not name still finds one.
    expect(variantFor(look, { facing: "north", lit: "false", waterlogged: "true" })?.m).toBe(0);
    expect(variantFor(look, {})?.m).toBe(0);
  });

  it("reads variants and the base part of a multipart block", () => {
    expect(
      blockVariants({
        variants: { "": [{ model: "block/stone" }, { model: "block/stone_mirrored" }] },
      }),
    ).toEqual([{ when: {}, ref: { model: "block/stone" } }]);
    expect(
      blockVariants({
        multipart: [
          { when: { north: "true" }, apply: { model: "block/fence_side" } },
          { apply: { model: "block/fence_post" } },
        ],
      }),
    ).toEqual([{ when: {}, ref: { model: "block/fence_post" } }]);
    expect(blockVariants({})).toEqual([]);
  });
});

describe("readBlockLooks", () => {
  it("reads a folder's assets, later sources winning, and keeps only the textures used", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-blocks-"));
    const put = (dir: string, rel: string, body: string) => {
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      writeFileSync(join(dir, rel), body);
    };
    const a = join(root, "a");
    const b = join(root, "b");
    put(
      a,
      "assets/mod/blockstates/box.json",
      JSON.stringify({ variants: { "": { model: "mod:block/box" } } }),
    );
    put(
      a,
      "assets/mod/models/block/box.json",
      JSON.stringify({ parent: "block/cube_all", textures: { all: "mod:block/old" } }),
    );
    put(a, "assets/mod/textures/block/old.png", "old");
    put(a, "assets/mod/textures/block/unused.png", "unused");
    put(
      b,
      "assets/mod/models/block/box.json",
      JSON.stringify({ parent: "block/cube_all", textures: { all: "mod:block/new" } }),
    );
    put(b, "assets/mod/textures/block/new.png", "new");
    const ix = readBlockLooks([a, b, join(root, "missing.jar")]);
    expect(ix.read).toBe(2);
    expect(ix.unread).toBe(1);
    expect(ix.blocks.get("mod:box")?.models[0]?.faces.up).toEqual({ tex: "mod:block/new" });
    expect([...ix.textures.keys()]).toEqual(["mod:block/new"]);
    expect(ix.textures.get("mod:block/new")?.toString()).toBe("new");
  });
});
