// Clicking a block in the 3D view (5.16.2): which block a ray from the camera meets first, the blocks like
// it, and what to say about it. Pure: the viewer passes three.js's ray in, and draws the answer.
// The view's coordinates are structure-mesh's: block (x, y, z) fills [x - sx/2, x - sx/2 + 1] on x,
// [y, y + 1] on y and [z - sz/2, z - sz/2 + 1] on z.
import type { Structure } from "@questline/minecraft";

type Vec = readonly [number, number, number];
type Shape = Pick<Structure, "size" | "blocks">;

/** Where each shown block is, by cell: the blocks up to layer `upTo` (y) when set, else all. */
export function blockCells(s: Shape, upTo?: number): Map<number, number> {
  const [sx, , sz] = s.size;
  const cells = new Map<number, number>();
  s.blocks.forEach((b, i) => {
    if (upTo === undefined || b[1] <= upTo) cells.set(b[0] + sx * (b[2] + sz * b[1]), i);
  });
  return cells;
}

/**
 * The index (in `s.blocks`) of the first shown block the ray meets, or null. Walks the grid cell by
 * cell from where the ray enters the structure's box, so a click costs a few dozen steps at most.
 */
export function pickBlock(
  s: Shape,
  cells: Map<number, number>,
  origin: Vec,
  dir: Vec,
  upTo?: number,
): number | null {
  const [sx, sy, sz] = s.size;
  const size = [sx, upTo === undefined ? sy : Math.min(sy, upTo + 1), sz] as const;
  const o = [origin[0] + sx / 2, origin[1], origin[2] + sz / 2];
  let near = 0;
  let far = Infinity;
  for (let a = 0; a < 3; a++) {
    const d = dir[a]!;
    if (d === 0) {
      if (o[a]! < 0 || o[a]! > size[a]!) return null;
      continue;
    }
    const t1 = (0 - o[a]!) / d;
    const t2 = (size[a]! - o[a]!) / d;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  if (near > far || size[1] <= 0) return null;
  const p = [0, 1, 2].map((a) => o[a]! + dir[a]! * (near + 1e-7));
  const cell = [0, 1, 2].map((a) => Math.min(size[a]! - 1, Math.max(0, Math.floor(p[a]!))));
  const step = [0, 1, 2].map((a) => Math.sign(dir[a]!));
  const delta = [0, 1, 2].map((a) => (dir[a] ? Math.abs(1 / dir[a]!) : Infinity));
  const next = [0, 1, 2].map((a) =>
    dir[a] ? ((dir[a]! > 0 ? cell[a]! + 1 : cell[a]!) - p[a]!) / dir[a]! : Infinity,
  );
  for (let n = size[0] + size[1] + size[2] + 3; n > 0; n--) {
    const hit = cells.get(cell[0]! + sx * (cell[2]! + sz * cell[1]!));
    if (hit !== undefined) return hit;
    const a = next[0]! < next[1]! ? (next[0]! < next[2]! ? 0 : 2) : next[1]! < next[2]! ? 1 : 2;
    cell[a]! += step[a]!;
    if (cell[a]! < 0 || cell[a]! >= size[a]!) return null;
    next[a]! += delta[a]!;
  }
  return null;
}

/** The blocks like block `index`: the same block, whichever way it faces. */
export function sameBlocks(s: Pick<Structure, "blocks" | "palette">, index: number): number[] {
  const id = s.palette[s.blocks[index]?.[3] ?? -1]?.block;
  if (!id) return [];
  const out: number[] = [];
  s.blocks.forEach((b, i) => {
    if (s.palette[b[3]]?.block === id) out.push(i);
  });
  return out;
}

const words = (id: string) =>
  id
    .split(/[_\-.]/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");

export type BlockInfo = {
  /** What it is called: its item's name. */
  name: string;
  /** "minecraft:oak_stairs". */
  block: string;
  /** The mod it comes from, from the namespace: "Mekanism". */
  mod: string;
  /** Its state: facing, half, waterlogged, as the structure has them. */
  props: [string, string][];
  /** The item it stands for when not the block's own (an AE2 cable drawn as the cable block). */
  item?: string;
  /** Its place in the structure, from the corner, and its layer (1-based) of all of them. */
  at: [number, number, number];
  layer: number;
  layers: number;
  /** How many of this block the whole build has. */
  same: number;
};

export function blockInfo(
  s: Pick<Structure, "size" | "blocks" | "palette">,
  names: string[],
  index: number,
): BlockInfo | null {
  const b = s.blocks[index];
  const state = b && s.palette[b[3]];
  if (!b || !state) return null;
  const [ns, path] = state.block.includes(":")
    ? state.block.split(":", 2)
    : ["minecraft", state.block];
  return {
    name: names[b[3]] ?? words(path!),
    block: state.block,
    mod: ns === "minecraft" ? "Minecraft" : words(ns!),
    props: Object.entries(state.props ?? {}).sort(([a], [c]) => a.localeCompare(c)),
    ...(state.item ? { item: state.item } : {}),
    at: [b[0], b[1], b[2]],
    layer: b[1] + 1,
    layers: s.size[1],
    same: sameBlocks(s, index).length,
  };
}
