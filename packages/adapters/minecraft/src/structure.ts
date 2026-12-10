// Builds in 3D (5.11): the structure format the website, the runner and Questline Link share, and the
// checks every structure passes before it is kept (an uploaded file, an in-game capture, and later the
// AI's, 5.12). Pure. docs/structure-format.md describes the format for the mod.
//
//   size     [x, y, z], at most STRUCTURE_LIMITS.side each
//   palette  the block states used: { block, props? }
//   blocks   one entry per block that is not air: [x, y, z, palette index], bottom layer first
//   credit   optional: who made it, for one from someone else's open-source project
//
// x runs east, y up, z south, from the structure's lowest north-west corner, as in Minecraft.
import type { Nbt } from "./nbt";

export const STRUCTURE_FORMAT = 1;
export const STRUCTURE_LIMITS = { side: 64, blocks: 32_768, palette: 1024, props: 16, value: 64 };

export type BlockState = {
  block: string;
  props?: Record<string, string>;
  /** The item it stands for, when not the block's own: an AE2 cable drawn as the cable block. */
  item?: string;
};

export type Structure = {
  format: typeof STRUCTURE_FORMAT;
  size: [number, number, number];
  palette: BlockState[];
  /** [x, y, z, palette index], sorted by y, then z, then x. */
  blocks: [number, number, number, number][];
  /** Who made it, for a structure taken from an open-source project (the library's, 5.11.2). */
  credit?: StructureCredit;
};

export type StructureCredit = {
  /** The author: "a1qs". */
  by: string;
  /** Their project: "Mekanism Ponders". */
  work: string;
  /** "LGPL-3.0". */
  licence: string;
  /** Where it comes from, https. */
  url: string;
};

const CREDIT_TEXT = /^[^<>\n]{1,80}$/;
const CREDIT_URL = /^https:\/\/[a-z0-9.-]+\/[^\s<>"]{0,200}$/i;

function checkCredit(c: unknown): StructureCredit | string {
  const r = c as Partial<Record<keyof StructureCredit, unknown>> | null;
  if (!r || typeof r !== "object") return "credit: not an object";
  for (const k of ["by", "work", "licence"] as const)
    if (typeof r[k] !== "string" || !CREDIT_TEXT.test(r[k])) return `credit: ${k}`;
  if (typeof r.url !== "string" || !CREDIT_URL.test(r.url)) return "credit: url";
  return { by: r.by as string, work: r.work as string, licence: r.licence as string, url: r.url };
}

const BLOCK_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const PROP = /^[a-z0-9_]+$/;

/** Blocks that are nothing to build: left out of every structure. */
export const EMPTY_BLOCKS = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:structure_void",
]);

const stateKey = (s: BlockState) =>
  `${s.block}${s.item ? `=${s.item}` : ""}[${Object.entries(s.props ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(",")}]`;

/**
 * A structure checked and made tidy, or why it is turned down: block ids and properties that read as
 * Minecraft's, whole positions inside the size, no position twice, within the limits. Air is dropped,
 * the palette keeps only the states used (each once), and the size shrinks to the blocks.
 */
export function checkStructure(raw: unknown): { structure: Structure } | { error: string } {
  const r = raw as Partial<Record<keyof Structure, unknown>> | null;
  if (!r || typeof r !== "object") return { error: "not a structure" };
  const L = STRUCTURE_LIMITS;
  const size = r.size;
  if (
    !Array.isArray(size) ||
    size.length !== 3 ||
    !size.every((n) => Number.isInteger(n) && n >= 1 && n <= L.side)
  )
    return { error: `size must be three whole numbers from 1 to ${L.side}` };
  const [sx, sy, sz] = size as number[];
  if (!Array.isArray(r.palette) || r.palette.length > L.palette)
    return { error: `the palette must list at most ${L.palette} block states` };
  const palette: BlockState[] = [];
  for (const [i, p] of r.palette.entries()) {
    const s = p as BlockState | null;
    if (!s || typeof s.block !== "string" || !BLOCK_ID.test(s.block))
      return { error: `palette ${i}: not a block id` };
    const props = s.props ?? {};
    if (typeof props !== "object" || Array.isArray(props)) return { error: `palette ${i}: props` };
    const entries = Object.entries(props);
    if (entries.length > L.props) return { error: `palette ${i}: more than ${L.props} props` };
    for (const [k, v] of entries)
      if (!PROP.test(k) || typeof v !== "string" || !PROP.test(v) || v.length > L.value)
        return { error: `palette ${i}: prop ${k}` };
    if (s.item !== undefined && (typeof s.item !== "string" || !BLOCK_ID.test(s.item)))
      return { error: `palette ${i}: not an item id` };
    palette.push({
      block: s.block,
      ...(entries.length ? { props: Object.fromEntries(entries) } : {}),
      ...(s.item ? { item: s.item } : {}),
    });
  }
  const credit = r.credit === undefined ? undefined : checkCredit(r.credit);
  if (typeof credit === "string") return { error: credit };
  if (!Array.isArray(r.blocks)) return { error: "no blocks" };
  if (r.blocks.length > sx! * sy! * sz!) return { error: "more blocks than the size holds" };

  // Keep what is not air, each state once.
  const index = new Map<string, number>();
  const used: BlockState[] = [];
  const seen = new Set<number>();
  const out: [number, number, number, number][] = [];
  for (const [n, b] of r.blocks.entries()) {
    if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isInteger(v)))
      return { error: `block ${n}: not [x, y, z, palette]` };
    const [x, y, z, p] = b as number[];
    if (x! < 0 || y! < 0 || z! < 0 || x! >= sx! || y! >= sy! || z! >= sz!)
      return { error: `block ${n}: outside the size` };
    const state = palette[p!];
    if (!state) return { error: `block ${n}: palette ${p} is not listed` };
    const at = (y! * sz! + z!) * sx! + x!;
    if (seen.has(at)) return { error: `block ${n}: a second block at ${x} ${y} ${z}` };
    seen.add(at);
    if (EMPTY_BLOCKS.has(state.block)) continue;
    const key = stateKey(state);
    let i = index.get(key);
    if (i === undefined) {
      i = used.length;
      index.set(key, i);
      used.push(state);
    }
    out.push([x!, y!, z!, i]);
  }
  if (!out.length) return { error: "no blocks but air" };
  if (out.length > L.blocks)
    return { error: `more than ${L.blocks.toLocaleString("en-US")} blocks` };

  // Shrink to the blocks, so the bottom layer is y 0.
  const min = [0, 1, 2].map((a) => Math.min(...out.map((b) => b[a]!)));
  const max = [0, 1, 2].map((a) => Math.max(...out.map((b) => b[a]!)));
  const blocks = out
    .map(
      (b) =>
        [b[0] - min[0]!, b[1] - min[1]!, b[2] - min[2]!, b[3]] as [number, number, number, number],
    )
    .sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
  return {
    structure: {
      format: STRUCTURE_FORMAT,
      size: [max[0]! - min[0]! + 1, max[1]! - min[1]! + 1, max[2]! - min[2]! + 1],
      palette: used,
      blocks,
      ...(credit ? { credit } : {}),
    },
  };
}

// --- From a structure file -------------------------------------------------------------------------

const ints = (v: Nbt | undefined): number[] | null => {
  if (v instanceof Int32Array) return [...v];
  if (Array.isArray(v) && v.every((x) => typeof x === "number")) return v as number[];
  return null;
};

/**
 * A vanilla structure file (a structure block's `.nbt`, which Create's schematics use too) as a raw
 * structure for `checkStructure`. Where the file has several palettes, the first is taken.
 */
export function structureFromNbt(root: { [key: string]: Nbt }): unknown {
  const size = ints(root.size);
  if (!size || size.length !== 3) throw new Error("not a structure file: no size");
  const list = Array.isArray(root.palette)
    ? root.palette
    : Array.isArray(root.palettes) && Array.isArray(root.palettes[0])
      ? (root.palettes[0] as Nbt[])
      : null;
  if (!list) throw new Error("not a structure file: no palette");
  const palette = list.map((p) => {
    const c = p as { Name?: Nbt; Properties?: Nbt };
    const props =
      c.Properties && typeof c.Properties === "object" && !Array.isArray(c.Properties)
        ? Object.fromEntries(
            Object.entries(c.Properties as Record<string, Nbt>).map(([k, v]) => [k, String(v)]),
          )
        : undefined;
    return {
      block: String(c.Name ?? ""),
      ...(props && Object.keys(props).length ? { props } : {}),
    };
  });
  if (!Array.isArray(root.blocks)) throw new Error("not a structure file: no blocks");
  const blocks = root.blocks.map((b) => {
    const c = b as { pos?: Nbt; state?: Nbt };
    const pos = ints(c.pos) ?? [];
    return [pos[0], pos[1], pos[2], typeof c.state === "number" ? c.state : -1];
  });
  return { format: STRUCTURE_FORMAT, size, palette, blocks };
}

// --- What the viewer and the materials list need --------------------------------------------------

/** Blocks per layer, bottom first. */
export function layerCounts(s: Pick<Structure, "size" | "blocks">): number[] {
  const out = new Array<number>(s.size[1]).fill(0);
  for (const b of s.blocks) out[b[1]]!++;
  return out;
}

/** Blocks whose item has another id: what a player holds to place them. */
const ITEM_OF: Record<string, string> = {
  "minecraft:wall_torch": "minecraft:torch",
  "minecraft:soul_wall_torch": "minecraft:soul_torch",
  "minecraft:redstone_wall_torch": "minecraft:redstone_torch",
  "minecraft:redstone_wire": "minecraft:redstone",
  "minecraft:tripwire": "minecraft:string",
  "minecraft:water": "minecraft:water_bucket",
  "minecraft:lava": "minecraft:lava_bucket",
  "minecraft:bubble_column": "minecraft:water_bucket",
  "minecraft:fire": "minecraft:flint_and_steel",
  "minecraft:wall_sign": "minecraft:oak_sign",
  "minecraft:piston_head": "",
  "minecraft:moving_piston": "",
};

/** The item to place a block, or null when there is none to place (a piston's head). */
export function itemOf(block: string): string | null {
  if (block in ITEM_OF) return ITEM_OF[block] || null;
  // Wall variants of signs, banners, heads and fans are placed with the standing item.
  const wall = /^([a-z0-9_.-]+):(.+)_wall_(sign|hanging_sign|banner|head|skull|fan)$/.exec(block);
  if (wall) return `${wall[1]}:${wall[2]}_${wall[3]}`;
  return block;
}

/** What to gather: items and how many, most first. Both halves of a door or bed count once. */
export function materials(
  s: Pick<Structure, "palette" | "blocks">,
): { item: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const b of s.blocks) {
    const state = s.palette[b[3]]!;
    const p = state.props ?? {};
    // The second half of a two-block thing (doors, beds, tall plants, Cobblemon's pasture).
    if (p.half === "upper" || p.part === "head" || p.part === "top") continue;
    const item = state.item ?? itemOf(state.block);
    if (!item) continue;
    // A slab block holding two slabs takes two.
    const n = p.type === "double" && state.block.endsWith("_slab") ? 2 : 1;
    counts.set(item, (counts.get(item) ?? 0) + n);
  }
  return [...counts]
    .map(([item, count]) => ({ item, count }))
    .sort((a, b) => b.count - a.count || a.item.localeCompare(b.item));
}
