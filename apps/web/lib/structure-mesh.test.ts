import { Color } from "three";
import { describe, expect, it } from "vitest";
import type { BlockLook, Structure } from "@questline/minecraft";
import { blockColor, layerParts, structureFaces, turn, turnDir } from "./structure-mesh";

const cube = (tex: string): BlockLook => ({
  models: [
    {
      faces: Object.fromEntries(
        ["up", "down", "north", "south", "east", "west"].map((d) => [d, { tex }]),
      ),
    },
  ],
  variants: [{ when: {}, m: 0 }],
});

const furnace: BlockLook = {
  models: [
    {
      faces: {
        up: { tex: "top" },
        down: { tex: "top" },
        north: { tex: "front" },
        south: { tex: "side" },
        east: { tex: "side" },
        west: { tex: "side" },
      },
    },
  ],
  variants: [
    { when: { facing: "north" }, m: 0 },
    { when: { facing: "east" }, m: 0, y: 90 },
  ],
};

const quads = (g: { positions: number[] }) => g.positions.length / 18;

describe("turns", () => {
  it("turns as blockstates do", () => {
    expect(turnDir("north", 0, 90)).toBe("east");
    expect(turnDir("east", 0, 90)).toBe("south");
    expect(turnDir("north", 0, 180)).toBe("south");
    // A piston facing down is turned x 90: its front (north) looks down.
    expect(turnDir("north", 90, 0)).toBe("down");
    expect(turnDir("up", 90, 0)).toBe("north");
    expect(turn([0, 0, 0], 0, 90)).toEqual([16, 0, 0]);
  });
});

describe("structureFaces", () => {
  const two: Structure = {
    format: 1,
    size: [2, 1, 1],
    palette: [{ block: "minecraft:stone" }],
    blocks: [
      [0, 0, 0, 0],
      [1, 0, 0, 0],
    ],
  };

  it("leaves out faces two full blocks share", () => {
    const g = structureFaces(two, { "minecraft:stone": cube("minecraft:block/stone") });
    expect(g).toHaveLength(1);
    expect(g[0]!.tex).toBe("minecraft:block/stone");
    expect(quads(g[0]!)).toBe(10);
  });

  it("shows faces next to see-through blocks, and plain colours without a look", () => {
    const s: Structure = {
      ...two,
      palette: [{ block: "minecraft:stone" }, { block: "minecraft:glass" }],
      blocks: [
        [0, 0, 0, 0],
        [1, 0, 0, 1],
      ],
    };
    const g = structureFaces(s, { "minecraft:stone": cube("minecraft:block/stone") });
    const stone = g.find((x) => x.tex === "minecraft:block/stone")!;
    const glass = g.find((x) => x.tex === null)!;
    expect(quads(stone)).toBe(6);
    expect(glass.color).toBe(blockColor("minecraft:glass"));
    // The glass hides nothing, but the stone hides the glass's face against it.
    expect(quads(glass)).toBe(5);
  });

  it("winds every face to look outward, turned or not", () => {
    for (const y of [0, 90, 180, 270])
      for (const x of [0, 90]) {
        const s: Structure = {
          format: 1,
          size: [1, 1, 1],
          palette: [{ block: "minecraft:furnace", props: { facing: "east" } }],
          blocks: [[0, 0, 0, 0]],
        };
        const look: BlockLook = { ...furnace, variants: [{ when: {}, m: 0, x, y }] };
        for (const g of structureFaces(s, { "minecraft:furnace": look }))
          for (let t = 0; t < g.positions.length; t += 9) {
            const p = g.positions.slice(t, t + 9);
            const a = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
            const b = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
            const n = [
              a[1]! * b[2]! - a[2]! * b[1]!,
              a[2]! * b[0]! - a[0]! * b[2]!,
              a[0]! * b[1]! - a[1]! * b[0]!,
            ];
            // The block's centre is at (0, 0.5, 0): the normal points away from it.
            const c = [p[0]!, p[1]! - 0.5, p[2]!];
            expect(n[0]! * c[0]! + n[1]! * c[1]! + n[2]! * c[2]!).toBeGreaterThan(0);
          }
      }
  });

  it("turns a block's faces by its state", () => {
    const s: Structure = {
      format: 1,
      size: [1, 1, 1],
      palette: [{ block: "minecraft:furnace", props: { facing: "east" } }],
      blocks: [[0, 0, 0, 0]],
    };
    const front = structureFaces(s, { "minecraft:furnace": furnace }).find(
      (x) => x.tex === "front",
    )!;
    // Every corner of the front face is on the east side (x = 0.5 from the centre).
    const xs = front.positions.filter((_, i) => i % 3 === 0);
    expect(new Set(xs)).toEqual(new Set([0.5]));
  });

  it("shows layers up to the step, the lower ones dimmed", () => {
    const tower: Structure = {
      format: 1,
      size: [1, 3, 1],
      palette: [{ block: "minecraft:stone" }],
      blocks: [
        [0, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 2, 0, 0],
      ],
    };
    const looks = { "minecraft:stone": cube("s") };
    const g = structureFaces(tower, looks, { upTo: 1, current: 1 })[0]!;
    // Two blocks, their shared faces hidden; the top of layer 1 shows, as nothing is above it yet.
    expect(quads(g)).toBe(10);
    const ys = g.positions.filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBe(2);
    // The lowest layer is dimmed; the current one is not.
    expect(Math.min(...g.colors)).toBeLessThan(0.3);
    expect(Math.max(...g.colors)).toBe(1);
  });
});

describe("blockColor", () => {
  it("is a colour three.js reads, not white", () => {
    const c = new Color().setStyle(blockColor("ae2:cable_bus"));
    expect(c.getHexString()).not.toBe("ffffff");
  });
});

describe("layerParts", () => {
  it("counts a layer's blocks by name", () => {
    expect(
      layerParts(
        {
          blocks: [
            [0, 0, 0, 0],
            [1, 0, 0, 1],
            [2, 0, 0, 1],
            [0, 1, 0, 0],
          ],
        },
        ["Stone", "Furnace"],
        0,
      ),
    ).toEqual([
      { name: "Furnace", count: 2 },
      { name: "Stone", count: 1 },
    ]);
  });
});
