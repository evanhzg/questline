import { describe, expect, it } from "vitest";
import {
  aiStructureInput,
  asStructureOps,
  checkAiStructure,
  forbiddenBlock,
  propValues,
  STRUCTURE_PROPOSAL,
  type AiStructureContext,
} from "./ai-structure";
import { questlineDraws } from "./library/found";
import { materials } from "./structure";

const LOOKS: Record<string, { variants: { when: Record<string, string>; m: number }[] }> = {
  "minecraft:stone": { variants: [{ when: {}, m: 0 }] },
  "minecraft:glass": { variants: [{ when: {}, m: 0 }] },
  "minecraft:furnace": {
    variants: ["north", "south", "east", "west"].flatMap((f) =>
      ["true", "false"].map((lit) => ({ when: { facing: f, lit }, m: 0 })),
    ),
  },
  "minecraft:command_block": { variants: [{ when: {}, m: 0 }] },
  "mekanism:creative_energy_cube": { variants: [{ when: {}, m: 0 }] },
  "ae2:cable_bus": { variants: [{ when: {}, m: 0 }] },
};

const ctx: AiStructureContext = {
  look: (b) => LOOKS[b],
  machines: ["minecraft:furnace"],
  parts: ["minecraft:furnace", "minecraft:stone", "ae2:import_bus"],
};

const answer = (
  shapes: unknown[],
  palette: unknown[] = [
    { block: "minecraft:stone" },
    { block: "minecraft:furnace", props: { facing: "south" } },
    { block: "minecraft:air" },
  ],
) => ({
  structure: { palette, shapes, about: "A stone floor with a furnace on it, facing south." },
});

describe("the AI's 3D models (5.12)", () => {
  it("turns shapes into blocks, a later one over an earlier one, air carving", () => {
    const r = checkAiStructure(
      answer([
        { shape: "box", from: [0, 0, 0], to: [2, 0, 2], use: 0 },
        { shape: "block", from: [1, 1, 1], use: 1 },
        { shape: "block", from: [0, 0, 0], use: 2 },
      ]),
      ctx,
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.structure.size).toEqual([3, 2, 3]);
    expect(r.structure.blocks).toHaveLength(9);
    expect(materials(r.structure)).toEqual([
      { item: "minecraft:stone", count: 8 },
      { item: "minecraft:furnace", count: 1 },
    ]);
    expect(r.about).toMatch(/furnace/);
  });

  it("draws shells, edges and lines", () => {
    const count = (shape: string) => {
      const r = checkAiStructure(
        answer([
          { shape, from: [0, 0, 0], to: shape === "line" ? [0, 0, 4] : [4, 4, 4], use: 0 },
          { shape: "block", from: [10, 0, 0], use: 1 },
        ]),
        ctx,
      );
      if ("error" in r) throw new Error(r.error);
      return r.structure.blocks.length - 1;
    };
    expect(count("box")).toBe(125);
    expect(count("shell")).toBe(125 - 27);
    expect(count("edges")).toBe(12 * 3 + 8);
    expect(count("line")).toBe(5);
  });

  it("turns down blocks outside the list", () => {
    const furnace = { shape: "block", from: [0, 1, 0], use: 1 };
    const with0 = (block: string, props?: Record<string, string>) =>
      checkAiStructure(
        answer(
          [{ shape: "block", from: [0, 0, 0], use: 0 }, furnace],
          [{ block, ...(props ? { props } : {}) }, { block: "minecraft:furnace" }],
        ),
        ctx,
      );
    expect(with0("minecraft:command_block")).toEqual({
      error: "palette 0: minecraft:command_block is not a block players build with",
    });
    expect("error" in with0("mekanism:creative_energy_cube")).toBe(true);
    expect(with0("mymod:made_up")).toEqual({
      error: "palette 0: mymod:made_up is not a block of the pack",
    });
    expect(with0("minecraft:furnace", { facing: "up" })).toEqual({
      error: "palette 0: minecraft:furnace has no facing=up",
    });
    // A property the blockstate file never names is left alone.
    expect("structure" in with0("minecraft:furnace", { waterlogged: "false" })).toBe(true);
  });

  it("keeps a part on a cable bus only when it is one of the build's", () => {
    const shapes = [
      { shape: "block", from: [0, 0, 0], use: 0 },
      { shape: "block", from: [1, 0, 0], use: 1 },
    ];
    const bus = (item: string) =>
      checkAiStructure(
        answer(shapes, [{ block: "ae2:cable_bus", item }, { block: "minecraft:furnace" }]),
        ctx,
      );
    expect("structure" in bus("ae2:import_bus")).toBe(true);
    expect(bus("ae2:export_bus")).toEqual({
      error: "palette 0: item ae2:export_bus is not one of the build's parts",
    });
  });

  it("holds the size limits", () => {
    expect(checkAiStructure(answer([{ shape: "block", from: [64, 0, 0], use: 1 }]), ctx)).toEqual({
      error: "shape 0: corners must be whole numbers from 0 to 63",
    });
    const big = checkAiStructure(
      answer([
        { shape: "box", from: [0, 0, 0], to: [63, 7, 63], use: 0 },
        { shape: "block", from: [0, 8, 0], use: 1 },
      ]),
      ctx,
    );
    expect(big).toEqual({ error: "32769 blocks, more than 32,768" });
    expect(
      checkAiStructure(answer([{ shape: "line", from: [0, 0, 0], to: [2, 2, 0], use: 1 }]), ctx),
    ).toEqual({ error: "shape 0: a line runs along one axis" });
    expect(
      checkAiStructure(
        answer(new Array(201).fill({ shape: "block", from: [0, 0, 0], use: 1 })),
        ctx,
      ),
    ).toEqual({ error: "1 to 200 shapes" });
  });

  it("needs every machine that is a block, plain words, and an answer", () => {
    expect(checkAiStructure(answer([{ shape: "block", from: [0, 0, 0], use: 0 }]), ctx)).toEqual({
      error: "the build's minecraft:furnace is not in it",
    });
    expect(
      checkAiStructure({ structure: { ...answer([]).structure, about: "See <b>this</b>" } }, ctx),
    ).toEqual({ error: "about: formatting codes or markup" });
    expect(checkAiStructure({ structure: null }, ctx)).toEqual({ error: "no structure" });
    expect(checkAiStructure(answer([{ shape: "block", from: [0, 0, 0], use: 9 }]), ctx)).toEqual({
      error: "shape 0: palette 9 is not listed",
    });
  });

  it("reads blockstate properties and forbidden blocks", () => {
    expect([...propValues(LOOKS["minecraft:furnace"]!).get("facing")!].sort()).toEqual([
      "east",
      "north",
      "south",
      "west",
    ]);
    expect(propValues({ variants: [{ when: { axis: "x|z" }, m: 0 }] }).get("axis")).toEqual(
      new Set(["x", "z"]),
    );
    expect(
      propValues({ variants: [{ when: {}, m: 0 }], connect: { north: ["true", "false"] } }).get(
        "north",
      ),
    ).toEqual(new Set(["true", "false"]));
    expect(forbiddenBlock("minecraft:bedrock")).toBe(true);
    expect(forbiddenBlock("ae2:creative_energy_cell")).toBe(true);
    expect(forbiddenBlock("mekanism:steel_casing")).toBe(false);
    expect(forbiddenBlock("create:mechanical_press")).toBe(false);
  });

  it("gives the AI the build's parts with their properties", () => {
    const input = aiStructureInput(
      {
        key: "smelter",
        title: "Smelter",
        kind: "processing",
        summary: "Smelts.",
        steps: ["Place it."],
        machines: [{ item: "minecraft:furnace", name: "Furnace", count: 2 }],
        materials: [{ item: "ae2:import_bus", name: "Import Bus", count: 1 }],
      },
      (b) => LOOKS[b],
      "palette 0: not a block id",
    );
    expect(input.build.machines[0]).toMatchObject({
      block: true,
      props: { facing: ["east", "north", "south", "west"], lit: ["false", "true"] },
    });
    expect(input.build.materials[0]).toMatchObject({ block: false });
    expect(input.lastTry).toBe("palette 0: not a block id");
    expect(input.limits.side).toBe(64);
  });

  it("reads a structure proposal's ops", () => {
    expect(asStructureOps({ kind: "builds", packId: "p" })).toBeNull();
    expect(
      asStructureOps({ kind: STRUCTURE_PROPOSAL, packId: "p", key: "k", structure: {} }),
    ).toMatchObject({ title: "k", replaces: "none" });
  });

  it("knows the builds Questline already draws", () => {
    expect(questlineDraws("mekanism-fission-reactor-failsafe")).toBe(true);
    expect(questlineDraws("no-such-build")).toBe(false);
  });
});
