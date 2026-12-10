import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBlockLooks } from "./block-files";
import {
  blockParts,
  blockVariants,
  connectOf,
  modelLook,
  partsFor,
  variantFor,
  whenHolds,
  type BlockLook,
} from "./blocks";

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
    // And each element as it is, for the viewer to draw the real shape.
    expect(look.elements).toEqual([
      {
        from: [0, 12, 0],
        to: [16, 14, 16],
        faces: { up: { tex: "mod:block/top" }, down: { tex: "mod:block/top" } },
      },
      {
        from: [1, 0, 1],
        to: [3, 12, 3],
        faces: { down: { tex: "minecraft:block/oak_log", tint: true } },
      },
    ]);
  });

  it("keeps an element's uv, turns, cullface and rotation; a plain cube keeps none", () => {
    const look = modelLook([
      {
        name: "mod:block/pipe",
        json: {
          textures: { 0: "mod:block/pipe" },
          elements: [
            {
              from: [5, 5, 0],
              to: [11, 11, 5],
              rotation: { origin: [8, 8, 8], axis: "y", angle: 22.5 },
              faces: {
                up: { texture: "#0", uv: [0, 0, 5, 6], rotation: 90, cullface: "north" },
              },
            },
          ],
        },
      },
    ]);
    expect(look.elements).toEqual([
      {
        from: [5, 5, 0],
        to: [11, 11, 5],
        rot: { origin: [8, 8, 8], axis: "y", angle: 22.5 },
        faces: { up: { tex: "mod:block/pipe", uv: [0, 0, 5, 6], rot: 90, cull: "north" } },
      },
    ]);
    const cube = modelLook([
      {
        name: "minecraft:block/cube",
        json: {
          textures: { all: "block/stone" },
          elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: "#all" } } }],
        },
      },
    ]);
    expect(cube.elements).toBeUndefined();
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

describe("multipart blocks", () => {
  const pipe = {
    multipart: [
      { apply: { model: "mod:block/core" } },
      { when: { north: "true" }, apply: { model: "mod:block/arm" } },
      { when: { east: "true" }, apply: { model: "mod:block/arm", y: 90 } },
      {
        when: { OR: [{ up: "true" }, { down: "true|false", north: "false" }] },
        apply: { model: "mod:block/x" },
      },
    ],
  };

  it("reads every part with its condition", () => {
    const parts = blockParts(pipe);
    expect(parts).toHaveLength(4);
    expect(parts[0]).toEqual({ ref: { model: "mod:block/core" } });
    expect(parts[2]).toEqual({ when: { east: "true" }, ref: { model: "mod:block/arm", y: 90 } });
    expect(blockParts({ variants: { "": { model: "a:b" } } })).toEqual([]);
  });

  it("tells which parts a state draws; a side left out counts as not joined", () => {
    const look: BlockLook = {
      models: [{ faces: {} }, { faces: {} }, { faces: {} }],
      variants: [{ when: {}, m: 0 }],
      parts: blockParts(pipe).map((p, i) => ({
        ...(p.when ? { when: p.when } : {}),
        m: Math.min(i, 2),
      })),
    };
    expect(partsFor(look, { north: "true" })).toHaveLength(2);
    expect(partsFor(look, {})).toHaveLength(2); // the core, and the OR's "north false" branch
    expect(whenHolds({ AND: [{ a: "1" }, { b: "2|3" }] }, { a: "1", b: "3" })).toBe(true);
    expect(whenHolds({ AND: [{ a: "1" }, { b: "2" }] }, { a: "1", b: "3" })).toBe(false);
  });

  it("finds the sides a block joins on, with their values", () => {
    expect(connectOf(blockParts(pipe), [])).toEqual({
      north: ["true", "false"],
      east: ["true", "false"],
      up: ["true", "false"],
      down: ["true", "false"],
    });
    // Redstone's values, and a facing that is not a join.
    expect(
      connectOf(
        [{ when: { north: "side|up" } }, { when: { north: "none" } }],
        [{ when: { facing: "north" } }],
      ),
    ).toEqual({ north: ["side", "up", "none"] });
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
