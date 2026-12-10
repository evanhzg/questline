import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { captureInput, MAX_FILE, structureFromFile } from "./structures";

/** A 1×1×1 structure file holding one stone block, written by hand. */
function stoneFile(): Buffer {
  const s = (x: string) => {
    const b = Buffer.from(x);
    const n = Buffer.alloc(2);
    n.writeUInt16BE(b.length);
    return Buffer.concat([n, b]);
  };
  const int = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(v);
    return b;
  };
  const ints = (v: number[]) => Buffer.concat([Buffer.from([3]), int(v.length), ...v.map(int)]);
  return Buffer.concat([
    Buffer.from([10]),
    s(""),
    Buffer.from([9]),
    s("size"),
    ints([1, 1, 1]),
    Buffer.from([9]),
    s("palette"),
    Buffer.from([10]),
    int(1),
    Buffer.from([8]),
    s("Name"),
    s("minecraft:stone"),
    Buffer.from([0]),
    Buffer.from([9]),
    s("blocks"),
    Buffer.from([10]),
    int(1),
    Buffer.from([9]),
    s("pos"),
    ints([0, 0, 0]),
    Buffer.from([3]),
    s("state"),
    int(0),
    Buffer.from([0]),
    Buffer.from([0]),
  ]);
}

describe("structure files on the website", () => {
  it("reads a gzipped or plain structure file", () => {
    for (const bytes of [gzipSync(stoneFile()), stoneFile()]) {
      const r = structureFromFile(bytes);
      expect(r).toEqual({
        structure: {
          format: 1,
          size: [1, 1, 1],
          palette: [{ block: "minecraft:stone" }],
          blocks: [[0, 0, 0, 0]],
        },
      });
    }
  });

  it("says why a file is turned down", () => {
    expect(structureFromFile(Buffer.from("not nbt at all"))).toEqual({
      error: expect.stringMatching(/^not a structure file/),
    });
    expect(structureFromFile(Buffer.alloc(MAX_FILE + 1))).toEqual({
      error: "the file is over 1 MB",
    });
  });

  it("takes Questline Link's capture as documented", () => {
    const capture = {
      build: "stone-box",
      player: "Steve",
      format: 1,
      size: [2, 1, 1],
      palette: [{ block: "minecraft:furnace", props: { facing: "north" } }],
      blocks: [[1, 0, 0, 0]],
    };
    expect(captureInput.safeParse(capture).success).toBe(true);
    expect(captureInput.safeParse({ ...capture, blocks: [[64, 0, 0, 0]] }).success).toBe(false);
    expect(captureInput.safeParse({ ...capture, extra: 1 }).success).toBe(false);
  });
});
