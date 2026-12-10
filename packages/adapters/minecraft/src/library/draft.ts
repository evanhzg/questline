// Drawing a build's structure in code (5.11.2): the models Questline draws for the library's builds.
// x runs east, y up, z south; any origin, the structure is shrunk to its blocks.
import { checkStructure, STRUCTURE_FORMAT, type BlockState, type Structure } from "../structure";

export type Props = Record<string, string>;
type V = [number, number, number];

/** A block to place: an id, or an id with its properties, or a stand-in for an item. */
export type Place = string | BlockState;

const asState = (p: Place, props?: Props): BlockState =>
  typeof p === "string" ? { block: p, ...(props ? { props } : {}) } : p;

/** An AE2 part (cable, bus, terminal, plane): drawn as the cable bus it sits in, counted as itself. */
export const ae2Part = (item: string): BlockState => ({ block: "ae2:cable_bus", item });

export class Draft {
  private cells = new Map<string, BlockState>();

  /** Places a block, over what was there. */
  set(x: number, y: number, z: number, block: Place, props?: Props): this {
    this.cells.set(`${x},${y},${z}`, asState(block, props));
    return this;
  }

  /** Takes a block away. */
  clear(x: number, y: number, z: number): this {
    this.cells.delete(`${x},${y},${z}`);
    return this;
  }

  /** Fills a box, both corners included. */
  fill(a: V, b: V, block: Place, props?: Props): this {
    const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    const [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const [z1, z2] = [Math.min(a[2], b[2]), Math.max(a[2], b[2])];
    for (let y = y1; y <= y2; y++)
      for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) this.set(x, y, z, block, props);
    return this;
  }

  /** The six faces of a box: a hollow shell. */
  shell(a: V, b: V, block: Place, props?: Props): this {
    const lo = [0, 1, 2].map((i) => Math.min(a[i]!, b[i]!)) as V;
    const hi = [0, 1, 2].map((i) => Math.max(a[i]!, b[i]!)) as V;
    for (let y = lo[1]; y <= hi[1]; y++)
      for (let z = lo[2]; z <= hi[2]; z++)
        for (let x = lo[0]; x <= hi[0]; x++)
          if ([x, y, z].some((v, i) => v === lo[i] || v === hi[i])) this.set(x, y, z, block, props);
    return this;
  }

  /** The twelve edges of a box: a frame. */
  edges(a: V, b: V, block: Place, props?: Props): this {
    const lo = [0, 1, 2].map((i) => Math.min(a[i]!, b[i]!)) as V;
    const hi = [0, 1, 2].map((i) => Math.max(a[i]!, b[i]!)) as V;
    for (let y = lo[1]; y <= hi[1]; y++)
      for (let z = lo[2]; z <= hi[2]; z++)
        for (let x = lo[0]; x <= hi[0]; x++) {
          const on = [x, y, z].filter((v, i) => v === lo[i] || v === hi[i]).length;
          if (on >= 2) this.set(x, y, z, block, props);
        }
    return this;
  }

  /** A straight line along one axis (or a single block), both ends included. */
  line(a: V, b: V, block: Place, props?: Props): this {
    return this.fill(a, b, block, props);
  }

  /** The blocks placed of each id (or stand-in item), for checks. */
  count(id: string): number {
    let n = 0;
    for (const s of this.cells.values()) if ((s.item ?? s.block) === id) n++;
    return n;
  }

  /** The structure, checked; throws when it breaks the format's rules. */
  structure(): Structure {
    const palette: BlockState[] = [];
    const index = new Map<string, number>();
    const pos = [...this.cells.keys()].map((k) => k.split(",").map(Number) as V);
    const min = [0, 1, 2].map((i) => Math.min(...pos.map((p) => p[i]!)));
    const max = [0, 1, 2].map((i) => Math.max(...pos.map((p) => p[i]!)));
    const blocks: [number, number, number, number][] = [];
    for (const [k, s] of this.cells) {
      const key = JSON.stringify(s);
      let i = index.get(key);
      if (i === undefined) {
        i = palette.length;
        index.set(key, i);
        palette.push(s);
      }
      const [x, y, z] = k.split(",").map(Number) as V;
      blocks.push([x - min[0]!, y - min[1]!, z - min[2]!, i]);
    }
    const r = checkStructure({
      format: STRUCTURE_FORMAT,
      size: [0, 1, 2].map((i) => max[i]! - min[i]! + 1),
      palette,
      blocks,
    });
    if ("error" in r) throw new Error(r.error);
    return r.structure;
  }
}
