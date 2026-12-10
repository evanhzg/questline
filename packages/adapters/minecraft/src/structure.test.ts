import { gzipSync, gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isGzip, readNbt } from "./nbt";
import {
  checkStructure,
  itemOf,
  layerCounts,
  materials,
  STRUCTURE_LIMITS,
  structureFromNbt,
  type Structure,
} from "./structure";

// A tiny NBT writer, enough to make structure files for the tests.
type W = { t: number; v: unknown };
const byte = (v: number): W => ({ t: 1, v });
const int = (v: number): W => ({ t: 3, v });
const str = (v: string): W => ({ t: 8, v });
const list = (t: number, v: W[]): W => ({ t: 9, v: { t, v } });
const comp = (v: Record<string, W>): W => ({ t: 10, v });
const ints = (v: number[]): W => list(3, v.map(int));

function write(root: Record<string, W>): Buffer {
  const out: Buffer[] = [];
  const s = (x: string) => {
    const b = Buffer.from(x, "utf8");
    const n = Buffer.alloc(2);
    n.writeUInt16BE(b.length);
    out.push(n, b);
  };
  const payload = (w: W) => {
    const b = Buffer.alloc(8);
    switch (w.t) {
      case 1:
        b.writeInt8(w.v as number);
        return out.push(b.subarray(0, 1));
      case 3:
        b.writeInt32BE(w.v as number);
        return out.push(b.subarray(0, 4));
      case 8:
        return s(w.v as string);
      case 9: {
        const l = w.v as { t: number; v: W[] };
        const h = Buffer.alloc(5);
        h.writeUInt8(l.t);
        h.writeInt32BE(l.v.length, 1);
        out.push(h);
        for (const x of l.v) payload(x);
        return;
      }
      case 10: {
        for (const [k, x] of Object.entries(w.v as Record<string, W>)) {
          out.push(Buffer.from([x.t]));
          s(k);
          payload(x);
        }
        out.push(Buffer.from([0]));
      }
    }
  };
  out.push(Buffer.from([10]));
  s("");
  payload(comp(root));
  return Buffer.concat(out);
}

/** A 3×2×1 structure file: a furnace on a stone floor, the rest air. */
const furnaceFile = () =>
  gzipSync(
    write({
      DataVersion: int(3955),
      size: ints([3, 2, 1]),
      palette: list(10, [
        comp({ Name: str("minecraft:stone") }),
        comp({ Name: str("minecraft:air") }),
        comp({
          Name: str("minecraft:furnace"),
          Properties: comp({ facing: str("north"), lit: str("false") }),
        }),
      ]),
      blocks: list(10, [
        comp({ pos: ints([0, 0, 0]), state: int(0) }),
        comp({ pos: ints([1, 0, 0]), state: int(0) }),
        comp({ pos: ints([2, 0, 0]), state: int(0) }),
        comp({ pos: ints([0, 1, 0]), state: int(1) }),
        comp({ pos: ints([1, 1, 0]), state: int(2) }),
        comp({ pos: ints([2, 1, 0]), state: int(1), nbt: comp({ x: byte(1) }) }),
      ]),
      entities: list(0, []),
    }),
  );

const ok = (raw: unknown): Structure => {
  const r = checkStructure(raw);
  if ("error" in r) throw new Error(r.error);
  return r.structure;
};

describe("structure files", () => {
  it("reads a vanilla structure file", () => {
    const file = furnaceFile();
    expect(isGzip(file)).toBe(true);
    const s = ok(structureFromNbt(readNbt(gunzipSync(file))));
    expect(s.size).toEqual([3, 2, 1]);
    expect(s.palette).toEqual([
      { block: "minecraft:stone" },
      { block: "minecraft:furnace", props: { facing: "north", lit: "false" } },
    ]);
    expect(s.blocks).toEqual([
      [0, 0, 0, 0],
      [1, 0, 0, 0],
      [2, 0, 0, 0],
      [1, 1, 0, 1],
    ]);
    expect(layerCounts(s)).toEqual([3, 1]);
  });

  it("takes the first of several palettes", () => {
    const raw = structureFromNbt(
      readNbt(
        write({
          size: ints([1, 1, 1]),
          palettes: list(9, [
            list(10, [comp({ Name: str("minecraft:oak_planks") })]),
            list(10, [comp({ Name: str("minecraft:spruce_planks") })]),
          ]),
          blocks: list(10, [comp({ pos: ints([0, 0, 0]), state: int(0) })]),
        }),
      ),
    );
    expect(ok(raw).palette).toEqual([{ block: "minecraft:oak_planks" }]);
  });

  it("turns down what does not read as NBT", () => {
    expect(() => readNbt(Buffer.from("hello"))).toThrow();
    expect(() => readNbt(write({ size: ints([1, 1, 1]) }).subarray(0, 10))).toThrow(
      /ends too early/,
    );
    // A list claiming more elements than the file has bytes fails at once.
    const huge = Buffer.from([10, 0, 0, 9, 0, 1, 97, 3, 0x7f, 0xff, 0xff, 0xff, 0]);
    expect(() => readNbt(huge)).toThrow(/ends too early/);
    expect(() => structureFromNbt(readNbt(write({ a: int(1) })))).toThrow(/no size/);
  });
});

describe("checkStructure", () => {
  const base = {
    format: 1,
    size: [4, 4, 4],
    palette: [{ block: "minecraft:stone" }, { block: "minecraft:air" }],
  };

  it("drops air, keeps each state once and shrinks to the blocks", () => {
    const s = ok({
      ...base,
      palette: [...base.palette, { block: "minecraft:stone" }],
      blocks: [
        [2, 3, 1, 0],
        [3, 2, 1, 2],
        [0, 0, 0, 1],
      ],
    });
    expect(s.size).toEqual([2, 2, 1]);
    expect(s.palette).toEqual([{ block: "minecraft:stone" }]);
    expect(s.blocks).toEqual([
      [1, 0, 0, 0],
      [0, 1, 0, 0],
    ]);
  });

  it("turns down broken structures", () => {
    const bad = (raw: unknown) => {
      const r = checkStructure(raw);
      return "error" in r ? r.error : null;
    };
    expect(bad(null)).toBe("not a structure");
    expect(bad({ ...base, size: [0, 1, 1], blocks: [] })).toMatch(/size/);
    expect(bad({ ...base, size: [STRUCTURE_LIMITS.side + 1, 1, 1], blocks: [] })).toMatch(/size/);
    expect(bad({ ...base, palette: [{ block: "Stone!" }], blocks: [] })).toMatch(/not a block id/);
    expect(
      bad({ ...base, palette: [{ block: "a:b", props: { facing: "<script>" } }], blocks: [] }),
    ).toMatch(/prop facing/);
    expect(bad({ ...base, blocks: [[4, 0, 0, 0]] })).toMatch(/outside/);
    expect(bad({ ...base, blocks: [[0, 0, 0, 5]] })).toMatch(/not listed/);
    expect(bad({ ...base, blocks: [[0, 0, 0.5, 0]] })).toMatch(/not \[x, y, z, palette\]/);
    expect(
      bad({
        ...base,
        blocks: [
          [1, 1, 1, 0],
          [1, 1, 1, 0],
        ],
      }),
    ).toMatch(/second block/);
    expect(bad({ ...base, blocks: [[0, 0, 0, 1]] })).toBe("no blocks but air");
  });

  it("keeps an item stand-in and a credit, and turns down bad ones", () => {
    const credit = {
      by: "a1qs",
      work: "Mekanism Ponders",
      licence: "LGPL-3.0",
      url: "https://github.com/a1qs/x",
    };
    const s = ok({
      ...base,
      palette: [{ block: "ae2:cable_bus", item: "ae2:fluix_glass_cable" }],
      blocks: [[0, 0, 0, 0]],
      credit,
    });
    expect(s.credit).toEqual(credit);
    expect(s.palette[0]).toEqual({ block: "ae2:cable_bus", item: "ae2:fluix_glass_cable" });
    const bad = (raw: unknown) => {
      const r = checkStructure({ ...base, blocks: [[0, 0, 0, 0]], ...(raw as object) });
      return "error" in r ? r.error : null;
    };
    expect(bad({ credit: { ...credit, url: "javascript:alert(1)" } })).toBe("credit: url");
    expect(bad({ credit: { ...credit, by: "<b>x</b>" } })).toBe("credit: by");
    expect(bad({ palette: [{ block: "a:b", item: "Not An Item" }] })).toMatch(/not an item id/);
  });
});

describe("materials", () => {
  it("counts what a player places", () => {
    const s = ok({
      format: 1,
      size: [4, 2, 2],
      palette: [
        { block: "minecraft:oak_door", props: { half: "lower" } },
        { block: "minecraft:oak_door", props: { half: "upper" } },
        { block: "minecraft:wall_torch", props: { facing: "east" } },
        { block: "minecraft:stone_slab", props: { type: "double" } },
        { block: "minecraft:red_bed", props: { part: "foot" } },
        { block: "minecraft:red_bed", props: { part: "head" } },
        { block: "minecraft:piston_head" },
        { block: "minecraft:redstone_wire" },
      ],
      blocks: [
        [0, 0, 0, 0],
        [0, 1, 0, 1],
        [1, 0, 0, 2],
        [2, 0, 0, 3],
        [3, 0, 0, 3],
        [0, 0, 1, 4],
        [1, 0, 1, 5],
        [2, 0, 1, 6],
        [3, 0, 1, 7],
      ],
    });
    expect(materials(s)).toEqual([
      { item: "minecraft:stone_slab", count: 4 },
      { item: "minecraft:oak_door", count: 1 },
      { item: "minecraft:red_bed", count: 1 },
      { item: "minecraft:redstone", count: 1 },
      { item: "minecraft:torch", count: 1 },
    ]);
  });

  it("knows the items of wall blocks", () => {
    expect(itemOf("minecraft:oak_wall_sign")).toBe("minecraft:oak_sign");
    expect(itemOf("minecraft:zombie_wall_head")).toBe("minecraft:zombie_head");
    expect(itemOf("minecraft:piston_head")).toBeNull();
    expect(itemOf("mekanism:steel_casing")).toBe("mekanism:steel_casing");
  });
});
