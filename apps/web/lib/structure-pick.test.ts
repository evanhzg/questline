import { describe, expect, it } from "vitest";
import type { Structure } from "@questline/minecraft";
import { blockCells, blockInfo, pickBlock, sameBlocks } from "./structure-pick";

// 4 wide, 3 high, 4 deep: stone on the floor's corner, two oak stairs, a tank on top.
const s = {
  format: 1,
  size: [4, 3, 4],
  palette: [
    { block: "minecraft:stone" },
    { block: "minecraft:oak_stairs", props: { half: "bottom", facing: "north" } },
    { block: "minecraft:oak_stairs", props: { half: "bottom", facing: "east" } },
    { block: "mekanism:basic_fluid_tank", item: "mekanism:basic_fluid_tank" },
  ],
  blocks: [
    [0, 0, 0, 0],
    [1, 0, 0, 1],
    [2, 0, 0, 2],
    [1, 2, 1, 3],
  ],
} as unknown as Structure;

describe("clicking a block in 3D (5.16.2)", () => {
  it("finds the first block a ray meets, in the view's coordinates", () => {
    const cells = blockCells(s);
    // Straight down onto block (1, *, 1): the tank on top, x 1 - 2 + 0.5, z 1 - 2 + 0.5.
    expect(pickBlock(s, cells, [-0.5, 10, -0.5], [0, -1, 0])).toBe(3);
    // Along the floor from the west, at z 0: stone first.
    expect(pickBlock(s, cells, [-10, 0.5, -1.5], [1, 0, 0])).toBe(0);
    // From the east: the facing-east stairs first.
    expect(pickBlock(s, cells, [10, 0.5, -1.5], [-1, 0, 0])).toBe(2);
    // A ray that misses the box, or crosses only air.
    expect(pickBlock(s, cells, [-10, 0.5, 10], [1, 0, 0])).toBeNull();
    expect(pickBlock(s, cells, [-10, 1.5, -1.5], [1, 0, 0])).toBeNull();
  });

  it("works on a slant, and sees through layers that are not shown", () => {
    const cells = blockCells(s);
    const d = Math.SQRT1_2;
    // Down at 45° from above the west side onto the floor's second block.
    expect(pickBlock(s, cells, [-2.5, 3, -1.5], [d, -d, 0])).toBe(1);
    // Layer by layer at layer 1: the tank (layer 3) is hidden, so the ray goes on to the floor.
    expect(pickBlock(s, blockCells(s, 0), [-0.5, 10, -0.5], [0, -1, 0], 0)).toBeNull();
    expect(pickBlock(s, blockCells(s, 0), [-0.5, 10, -1.5], [0, -1, 0], 0)).toBe(1);
  });

  it("highlights the same block whichever way it faces", () => {
    expect(sameBlocks(s, 1)).toEqual([1, 2]);
    expect(sameBlocks(s, 0)).toEqual([0]);
    expect(sameBlocks(s, 9)).toEqual([]);
  });

  it("says what the block is", () => {
    expect(blockInfo(s, ["Stone", "Oak Stairs", "Oak Stairs", "Basic Fluid Tank"], 2)).toEqual({
      name: "Oak Stairs",
      block: "minecraft:oak_stairs",
      mod: "Minecraft",
      props: [
        ["facing", "east"],
        ["half", "bottom"],
      ],
      at: [2, 0, 0],
      layer: 1,
      layers: 3,
      same: 2,
    });
    const tank = blockInfo(s, [], 3);
    expect(tank).toMatchObject({ name: "Basic Fluid Tank", mod: "Mekanism", layer: 3, same: 1 });
    expect(blockInfo(s, [], 9)).toBeNull();
  });
});
