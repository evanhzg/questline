// The AI's own 3D models for the builds library (5.12). The runner's `structure` job draws a build that
// has no model, or only its machines in a row, as shapes (boxes, shells, edges, lines and single blocks)
// over a short palette; Questline turns the shapes into blocks and checks the result before the owner
// sees it. Only a block list and a size limit decide what the AI may propose (docs/PLAN.md):
//
//   blocks  every block is one the pack's files have, none is a creative or admin block, and each
//           property takes a value the block's blockstate file uses; every machine of the build that
//           is a block is in it
//   size    at most AI_STRUCTURE_LIMITS.side a side and AI_STRUCTURE_LIMITS.blocks blocks
//
// What passes waits as a proposal on the owner's account, reviewed on the build's page. Pure.
import type { BlockLook } from "./blocks";
import type { BuildKind } from "./builds";
import {
  checkStructure,
  EMPTY_BLOCKS,
  itemOf,
  STRUCTURE_FORMAT,
  type Structure,
} from "./structure";
import { textProblem } from "./walkthrough";

/** Smaller than the format's: an AI model is a guide to the layout, never a whole base. */
export const AI_STRUCTURE_LIMITS = {
  // The owner's choice (2026-12-10): the same limits as any structure, 64 a side and 32,768 blocks.
  side: 64,
  blocks: 32_768,
  shapes: 200,
  palette: 48,
  about: 300,
  /** Runs that failed for one build before it is left out. */
  tries: 3,
};

export const SHAPES = ["block", "line", "box", "shell", "edges"] as const;
export type ShapeKind = (typeof SHAPES)[number];

/** A shape as the AI writes it: `use` is an index in its palette, `to` the far corner (a block: none). */
export type Shape = {
  shape: ShapeKind;
  from: [number, number, number];
  to?: [number, number, number];
  use: number;
};

/** What the AI returns: its drawing, or none when it is not sure how the build looks. */
export type AiStructureAnswer = {
  structure: {
    palette: { block: string; props?: Record<string, string>; item?: string }[];
    shapes: Shape[];
    /** One or two plain sentences on the layout, for the owner's review. */
    about: string;
  } | null;
};

const BLOCK_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/** Blocks no player builds with: admin blocks, and blocks only the world makes. */
export const FORBIDDEN_BLOCKS = new Set([
  "minecraft:command_block",
  "minecraft:chain_command_block",
  "minecraft:repeating_command_block",
  "minecraft:structure_block",
  "minecraft:jigsaw",
  "minecraft:barrier",
  "minecraft:light",
  "minecraft:bedrock",
  "minecraft:spawner",
  "minecraft:trial_spawner",
  "minecraft:vault",
  "minecraft:end_portal",
  "minecraft:end_gateway",
  "minecraft:nether_portal",
  "minecraft:end_portal_frame",
  "minecraft:reinforced_deepslate",
  "minecraft:budding_amethyst",
  "minecraft:moving_piston",
]);

/** Creative-only blocks of any mod: Mekanism's creative cube, AE2's creative cell, command blocks. */
const FORBIDDEN_PATH = /(^|[_/])(creative|command_block)([_/]|$)/;

/** True for a block the AI may never place. */
export const forbiddenBlock = (id: string) =>
  FORBIDDEN_BLOCKS.has(id) || FORBIDDEN_PATH.test(id.split(":")[1] ?? "");

/**
 * The values each property takes in a block's blockstate file, when the file names them: its variants,
 * and the sides a multipart block joins on. A property the file never names (waterlogged, often) is not checked.
 */
export function propValues(
  look: Pick<BlockLook, "variants" | "connect">,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const v of look.variants)
    for (const [k, val] of Object.entries(v.when))
      for (const one of val.split("|")) {
        const set = out.get(k) ?? new Set<string>();
        set.add(one);
        out.set(k, set);
      }
  // A multipart block's sides (5.11.6): a fence's north is "true" or "false".
  for (const [side, vals] of Object.entries(look.connect ?? {}))
    out.set(side, new Set([...(out.get(side) ?? []), ...(vals ?? [])]));
  return out;
}

/** What the checker knows of the pack and the build. */
export type AiStructureContext = {
  /** How a block looks, from the pack's files; undefined for a block the pack does not have. */
  look: (block: string) => Pick<BlockLook, "variants" | "connect"> | undefined;
  /** The build's machines: each one that is a block must be in the model. */
  machines: string[];
  /** Every part of the build (machines and materials): the only items a palette `item` may name. */
  parts: string[];
};

const isCoord = (v: unknown, side: number) =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < side);

/**
 * The AI's drawing, turned into blocks and checked, or why it is turned down. Shapes apply in order, a
 * later one over an earlier one; air carves (a door in a shell).
 */
export function checkAiStructure(
  raw: unknown,
  ctx: AiStructureContext,
): { structure: Structure; about: string } | { error: string } {
  const L = AI_STRUCTURE_LIMITS;
  const s = (raw as AiStructureAnswer | null)?.structure;
  if (!s || typeof s !== "object") return { error: "no structure" };
  const about = typeof s.about === "string" ? s.about.trim() : "";
  const aboutProblem = textProblem(about, L.about);
  if (aboutProblem) return { error: `about: ${aboutProblem}` };
  if (!Array.isArray(s.palette) || !s.palette.length || s.palette.length > L.palette)
    return { error: `the palette must list 1 to ${L.palette} blocks` };
  const parts = new Set(ctx.parts);
  for (const [i, p] of s.palette.entries()) {
    const id = typeof p?.block === "string" ? p.block : "";
    if (!BLOCK_ID.test(id)) return { error: `palette ${i}: not a block id` };
    if (EMPTY_BLOCKS.has(id)) continue;
    if (forbiddenBlock(id))
      return { error: `palette ${i}: ${id} is not a block players build with` };
    const look = ctx.look(id);
    if (!look) return { error: `palette ${i}: ${id} is not a block of the pack` };
    const values = propValues(look);
    for (const [k, v] of Object.entries(p.props ?? {})) {
      const known = values.get(k);
      if (known && !known.has(String(v)))
        return { error: `palette ${i}: ${id} has no ${k}=${String(v)}` };
    }
    if (p.item !== undefined && !parts.has(p.item))
      return { error: `palette ${i}: item ${String(p.item)} is not one of the build's parts` };
  }
  if (!Array.isArray(s.shapes) || !s.shapes.length || s.shapes.length > L.shapes)
    return { error: `1 to ${L.shapes} shapes` };

  const cells = new Map<number, number>();
  const at = (x: number, y: number, z: number) => (y * L.side + z) * L.side + x;
  for (const [n, sh] of s.shapes.entries()) {
    if (!sh || !(SHAPES as readonly string[]).includes(sh.shape))
      return { error: `shape ${n}: not one of ${SHAPES.join(", ")}` };
    if (!isCoord(sh.from, L.side) || (sh.to !== undefined && !isCoord(sh.to, L.side)))
      return { error: `shape ${n}: corners must be whole numbers from 0 to ${L.side - 1}` };
    if (!Number.isInteger(sh.use) || !s.palette[sh.use])
      return { error: `shape ${n}: palette ${sh.use} is not listed` };
    const a = sh.from;
    const b = sh.shape === "block" || !sh.to ? sh.from : sh.to;
    const lo = [0, 1, 2].map((i) => Math.min(a[i]!, b[i]!));
    const hi = [0, 1, 2].map((i) => Math.max(a[i]!, b[i]!));
    if (sh.shape === "line" && [0, 1, 2].filter((i) => lo[i] !== hi[i]).length > 1)
      return { error: `shape ${n}: a line runs along one axis` };
    for (let y = lo[1]!; y <= hi[1]!; y++)
      for (let z = lo[2]!; z <= hi[2]!; z++)
        for (let x = lo[0]!; x <= hi[0]!; x++) {
          const on = [x, y, z].filter((v, i) => v === lo[i] || v === hi[i]).length;
          if (sh.shape === "shell" && on < 1) continue;
          if (sh.shape === "edges" && on < 2) continue;
          cells.set(at(x, y, z), sh.use);
        }
  }
  const blocks: [number, number, number, number][] = [];
  for (const [k, p] of cells) {
    if (EMPTY_BLOCKS.has(s.palette[p]!.block)) continue;
    blocks.push([
      k % L.side,
      Math.floor(k / (L.side * L.side)),
      Math.floor(k / L.side) % L.side,
      p,
    ]);
  }
  if (blocks.length > L.blocks)
    return { error: `${blocks.length} blocks, more than ${L.blocks.toLocaleString("en-US")}` };
  const checked = checkStructure({
    format: STRUCTURE_FORMAT,
    size: [L.side, L.side, L.side],
    palette: s.palette.map((p) => ({
      block: p.block,
      ...(p.props && Object.keys(p.props).length ? { props: p.props } : {}),
      ...(p.item ? { item: p.item } : {}),
    })),
    blocks,
  });
  if ("error" in checked) return checked;

  // Every machine that is a block is placed, as itself or as the part a cable bus stands for.
  const placed = new Set(
    checked.structure.palette.map((p) => p.item ?? itemOf(p.block) ?? p.block),
  );
  const missing = ctx.machines.filter((m) => ctx.look(m) && !placed.has(m));
  if (missing.length) return { error: `the build's ${missing.join(", ")} is not in it` };
  return { structure: checked.structure, about };
}

/** A part of a build as the AI reads it: whether it is a block, and the properties its states take. */
export type AiPart = {
  item: string;
  name: string;
  count: number;
  block: boolean;
  props?: Record<string, string[]>;
};

/** What the AI reads: the build, its parts with their properties, the limits, and its last try's error. */
export function aiStructureInput(
  build: {
    key: string;
    title: string;
    kind: BuildKind;
    summary: string;
    steps: string[];
    machines: { item: string; name: string; count: number }[];
    materials: { item: string; name: string; count: number }[];
  },
  look: (block: string) => Pick<BlockLook, "variants" | "connect"> | undefined,
  lastError?: string,
) {
  const part = (p: { item: string; name: string; count: number }): AiPart => {
    const l = look(p.item);
    const values = l ? propValues(l) : new Map<string, Set<string>>();
    return {
      item: p.item,
      name: p.name,
      count: p.count,
      block: Boolean(l),
      ...(values.size
        ? { props: Object.fromEntries([...values].map(([k, v]) => [k, [...v].sort()])) }
        : {}),
    };
  };
  return {
    build: {
      key: build.key,
      title: build.title,
      kind: build.kind,
      summary: build.summary,
      steps: build.steps,
      machines: build.machines.map(part),
      materials: build.materials.map(part),
    },
    limits: {
      side: AI_STRUCTURE_LIMITS.side,
      blocks: AI_STRUCTURE_LIMITS.blocks,
      shapes: AI_STRUCTURE_LIMITS.shapes,
      palette: AI_STRUCTURE_LIMITS.palette,
    },
    ...(lastError ? { lastTry: lastError } : {}),
  };
}

// --- Proposals ------------------------------------------------------------------------------------

/** `Proposal.ops.kind` of the AI's model for one build, waiting for the owner on the build's page. */
export const STRUCTURE_PROPOSAL = "structure";

/**
 * What the model replaces: no model at all, the build's machines in a row, or another model Questline
 * drew. Every build but a real one and the owner's own (owner's choice, 2026-12-10).
 */
export type StructureGap = "none" | "row" | "drawn";

export type StructureOps = {
  kind: typeof STRUCTURE_PROPOSAL;
  packId: string;
  key: string;
  title: string;
  replaces: StructureGap;
  structure: Structure;
  /** The AI's words on the layout. */
  about: string;
  /** The owner's answer. */
  decision?: { accepted: boolean; reason?: string };
  /** Set by the runner once handled: published, or why not (an upload of the owner's came first). */
  published?: { at: string; skipped?: string };
};

/** The proposal's ops when it is the AI's model for a build, else null. */
export function asStructureOps(v: unknown): StructureOps | null {
  const o = v as Partial<StructureOps> | null;
  return o &&
    typeof o === "object" &&
    o.kind === STRUCTURE_PROPOSAL &&
    typeof o.packId === "string" &&
    typeof o.key === "string" &&
    o.structure &&
    typeof o.structure === "object"
    ? ({ title: o.key, about: "", replaces: "none", ...o } as StructureOps)
    : null;
}
