import { describe, expect, it } from "vitest";
import type { Structure } from "@questline/minecraft";
import { materialOf, structureThumb } from "./structure-thumb";

const s = (size: [number, number, number], blocks: [number, number, number, number][]) =>
  ({
    size,
    palette: [{ block: "minecraft:cobblestone" }, { block: "minecraft:oak_log" }],
    blocks,
  }) as unknown as Structure;

describe("a build's picture (5.17.1)", () => {
  it("colours a block by what it is made of", () => {
    expect(materialOf("minecraft:cobblestone")).toEqual(materialOf("minecraft:stone"));
    expect(materialOf("minecraft:oak_log")[0]).toBe(30);
    expect(materialOf("mekanism:basic_energy_cube")[1]).toBeLessThan(20);
    expect(materialOf("minecraft:sandstone")).not.toEqual(materialOf("minecraft:sand"));
    // An unknown block: always the same quiet colour.
    expect(materialOf("odd:thing")).toEqual(materialOf("odd:thing"));
    expect(materialOf("odd:thing")[1]).toBe(22);
  });

  it("draws only the faces you can see", () => {
    const one = structureThumb(s([1, 1, 1], [[0, 0, 0, 0]])).svg;
    expect(one.match(/M-?\d/g)).toHaveLength(3);
    // Two blocks side by side on x: the shared face is hidden, so 5 faces, not 6.
    const two = structureThumb(
      s(
        [2, 1, 1],
        [
          [0, 0, 0, 0],
          [1, 0, 0, 0],
        ],
      ),
    ).svg;
    expect(two.match(/M-?\d/g)).toHaveLength(5);
    expect(two).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="[-\d. ]+"/);
    expect(two).not.toMatch(/script|NaN|Infinity/);
  });

  it("draws a big model coarser, with a bounded size", () => {
    const blocks: [number, number, number, number][] = [];
    for (let x = 0; x < 64; x++)
      for (let z = 0; z < 64; z++) for (let y = 0; y < 8; y++) blocks.push([x, y, z, (x + z) % 2]);
    const { svg, step } = structureThumb(s([64, 8, 64], blocks));
    expect(step).toBeGreaterThanOrEqual(3);
    expect(svg.length).toBeLessThan(400_000);
  });
});
