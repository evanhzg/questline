// The 3D viewer's geometry (5.11), with no three.js in it so it can be tested: each block's model turned
// as its blockstate says, its faces gathered by texture, faces a full neighbour hides left out. Faces
// carry Minecraft's flat shading (top bright, sides darker) in their colour, so the viewer needs no lights.
import {
  DIRS,
  partsFor,
  variantFor,
  type BlockLook,
  type Dir,
  type ElementLook,
  type ModelLook,
  type Structure,
} from "@questline/minecraft";

export type FaceGroup = {
  /** The texture ("mod:block/x"), or null for a plain colour (`color`). */
  tex: string | null;
  color?: string;
  /** Plants and other crossed planes: both sides shown, cut out where the texture is clear. */
  cross?: true;
  /** Water and the like: drawn see-through. */
  liquid?: true;
  positions: number[];
  uvs: number[];
  colors: number[];
};

export type MeshOptions = {
  /** Only layers up to this one (y), when set. */
  upTo?: number;
  /** In step mode, the layer being built: the ones below are dimmed. */
  current?: number;
};

const SHADE: Record<Dir, number> = {
  up: 1,
  down: 0.5,
  north: 0.8,
  south: 0.8,
  east: 0.6,
  west: 0.6,
};
const NORMAL: Record<Dir, [number, number, number]> = {
  up: [0, 1, 0],
  down: [0, -1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
};
/** Biome tints, at a temperate plains' colours. */
const GRASS = [0.49, 0.74, 0.42];
const WATER = [0.25, 0.46, 0.89];
const DIM = 0.45;

/** Blocks that never hide their neighbours' faces: you see through them. */
const SEE_THROUGH =
  /glass|leaves|ice$|_ice|water|lava|slime|honey_block|spawner|barrier|grate|scaffolding/;

type Vec = [number, number, number];

/** A point of a block (in sixteenths) turned by a blockstate's x then y turns, around its centre. */
export function turn(p: Vec, x = 0, y = 0): Vec {
  let [a, b, c] = p;
  for (let i = 0; i < ((x / 90) & 3); i++) [b, c] = [c, 16 - b]; // north goes down
  for (let i = 0; i < ((y / 90) & 3); i++) [a, c] = [16 - c, a]; // north goes east
  return [a, b, c];
}

/** Which way a face points once turned. */
export function turnDir(d: Dir, x = 0, y = 0): Dir {
  const n = NORMAL[d];
  const t = turn([8 + n[0], 8 + n[1], 8 + n[2]], x, y);
  const v = [t[0] - 8, t[1] - 8, t[2] - 8];
  return DIRS.find((k) => NORMAL[k].every((c, i) => c === v[i]))!;
}

/** A face's four corners (in sixteenths, counter-clockwise seen from outside) and their uvs. */
function faceQuad(d: Dir, box: number[]): { p: Vec[]; uv: [number, number][] } {
  const [x1, y1, z1, x2, y2, z2] = box as [number, number, number, number, number, number];
  const q: Record<Dir, Vec[]> = {
    up: [
      [x1, y2, z2],
      [x2, y2, z2],
      [x2, y2, z1],
      [x1, y2, z1],
    ],
    down: [
      [x1, y1, z1],
      [x2, y1, z1],
      [x2, y1, z2],
      [x1, y1, z2],
    ],
    north: [
      [x2, y1, z1],
      [x1, y1, z1],
      [x1, y2, z1],
      [x2, y2, z1],
    ],
    south: [
      [x1, y1, z2],
      [x2, y1, z2],
      [x2, y2, z2],
      [x1, y2, z2],
    ],
    east: [
      [x2, y1, z2],
      [x2, y1, z1],
      [x2, y2, z1],
      [x2, y2, z2],
    ],
    west: [
      [x1, y1, z1],
      [x1, y1, z2],
      [x1, y2, z2],
      [x1, y2, z1],
    ],
  };
  const p = q[d];
  // The texture as the face sees it: u across, v up (up and down faces: x across, z down the image).
  const uv = p.map(([x, y, z]): [number, number] => {
    switch (d) {
      case "up":
      case "down":
        return [x / 16, 1 - z / 16];
      case "north":
        return [1 - x / 16, y / 16];
      case "south":
        return [x / 16, y / 16];
      case "east":
        return [1 - z / 16, y / 16];
      case "west":
        return [z / 16, y / 16];
    }
  });
  return { p, uv };
}

/** A plain colour for a block with no look or texture, the same every time. */
export function blockColor(block: string): string {
  let h = 0;
  for (const c of block) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  // With commas: three.js reads only that form, and draws anything else white.
  return `hsl(${h % 360}, 30%, ${45 + ((h >> 9) % 20)}%)`;
}

const FULL = [0, 0, 0, 16, 16, 16];

/** Pipes, cables and the like: they join their own kind and the machines they touch. */
const CONDUIT = /pipe|cable|conduit|duct|tube|transmitter|transporter|cable_bus/;
/** What redstone dust turns toward. */
const REDSTONE =
  /redstone|repeater|comparator|observer|lever|button|daylight_detector|target|trapped_chest|lectern|tripwire_hook|pressure_plate|sculk_sensor/;
/** Vanilla blocks a pipe joins: the ones that hold items or fluids. */
const VANILLA_HOLDERS =
  /^minecraft:(chest|trapped_chest|barrel|hopper|furnace|blast_furnace|smoker|dispenser|dropper|cauldron|water_cauldron|lava_cauldron|.*shulker_box|composter|brewing_stand|crafter)$/;
/** The kind of a fence, pane, wall or bars: its last word. */
const family = (id: string) => /(fence|pane|wall|bars|fence_gate)$/.exec(id)?.[1] ?? null;

type Palette = Structure["palette"][number];

/** Whether a block at `self` joins its neighbour `other` (undefined: air or outside). */
export function joins(self: Palette, other: Palette | undefined, otherSolid: boolean): boolean {
  if (!other) return false;
  if (other.block === self.block && other.item === self.item) return true;
  // AE2's cables, buses and terminals all sit in cable buses, and join through them.
  if (self.block === "ae2:cable_bus" && other.block === "ae2:cable_bus") return true;
  const me = self.item ?? self.block;
  const it = other.item ?? other.block;
  if (self.block === "minecraft:redstone_wire") return REDSTONE.test(it);
  if (CONDUIT.test(me)) {
    if (CONDUIT.test(it)) return false; // another kind of pipe or cable
    return !it.startsWith("minecraft:") || VANILLA_HOLDERS.test(it);
  }
  const f = family(self.block);
  if (f) return family(other.block) === f || otherSolid;
  return otherSolid;
}

/** Minecraft's own uv of a face's corner, in pixels, v down from the top. */
function defaultUv(d: Dir, [x, y, z]: Vec): [number, number] {
  switch (d) {
    case "north":
      return [16 - x, 16 - y];
    case "south":
      return [x, 16 - y];
    case "east":
      return [16 - z, 16 - y];
    case "west":
      return [z, 16 - y];
    case "up":
      return [x, z];
    case "down":
      return [x, 16 - z];
  }
}

/** A point turned around an axis through `origin`, in degrees. */
function spin(p: Vec, r: NonNullable<ElementLook["rot"]>): Vec {
  const a = (r.angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [x, y, z] = [p[0] - r.origin[0], p[1] - r.origin[1], p[2] - r.origin[2]];
  const q: Vec =
    r.axis === "x"
      ? [x, y * c - z * s, y * s + z * c]
      : r.axis === "y"
        ? [x * c + z * s, y, -x * s + z * c]
        : [x * c - y * s, x * s + y * c, z];
  return [q[0] + r.origin[0], q[1] + r.origin[1], q[2] + r.origin[2]];
}

/** The uvs of a face's corners (0 to 1, v up), from its uv box and turn as the model file gives them. */
export function elementUvs(d: Dir, pts: Vec[], uv?: number[], rot = 0): [number, number][] {
  const def = pts.map((p) => defaultUv(d, p));
  const us = def.map((c) => c[0]);
  const vs = def.map((c) => c[1]);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const box = uv ?? [u0, v0, u1, v1];
  return def.map(([du, dv]) => {
    // Where the corner sits on the face, 0 to 1 across and down.
    let tu = u1 > u0 ? (du - u0) / (u1 - u0) : 0;
    let tv = v1 > v0 ? (dv - v0) / (v1 - v0) : 0;
    // The texture turned clockwise on the face.
    if (rot === 90) [tu, tv] = [tv, 1 - tu];
    else if (rot === 180) [tu, tv] = [1 - tu, 1 - tv];
    else if (rot === 270) [tu, tv] = [1 - tv, tu];
    const u = box[0]! + tu * (box[2]! - box[0]!);
    const v = box[1]! + tv * (box[3]! - box[1]!);
    return [u / 16, 1 - v / 16];
  });
}

const drawable = (m: ModelLook | undefined): m is ModelLook =>
  Boolean(m && (m.cross || m.elements?.length || Object.keys(m.faces).length));

/** Textures the game blends over another, which drawn alone hide what is under them. */
const SKIP_TEX = new Set(["minecraft:block/redstone_dust_overlay"]);

/** Redstone's own tint, at full power (the game reddens it by power). */
const REDSTONE_TINT = [0.95, 0.15, 0.08];

/** What one palette entry draws, once its state is known. */
type Piece = { model: ModelLook; x: number; y: number };

/** The faces to draw, grouped by texture. Positions are in blocks, centred on the structure. */
export function structureFaces(
  s: Structure,
  looks: Record<string, BlockLook>,
  opt: MeshOptions = {},
): FaceGroup[] {
  const [sx, sy, sz] = s.size;
  const shown = s.blocks.filter((b) => opt.upTo === undefined || b[1] <= opt.upTo);
  // What each palette entry is: whether it hides its neighbours' faces, how it is coloured, and for one
  // whose look the pack does not describe, whether it is a cable to draw as a plain tube.
  const kinds = s.palette.map((p) => {
    const look = looks[p.block];
    const v = look ? variantFor(look, p.props) : null;
    // Its model for that state, or the first that can be drawn (a formed multiblock's has nothing).
    const usable = look
      ? ([v, ...look.variants].map((x) => (x ? look.models[x.m] : undefined)).find(drawable) ??
        null)
      : null;
    const full = !look?.parts && (!usable || (!usable.box && !usable.cross && !usable.elements));
    // A cable with no shape of its own (no look, or a custom model the files only give a texture for).
    const tube =
      (CONDUIT.test(p.item ?? p.block) || p.block === "ae2:cable_bus") &&
      !look?.parts &&
      !usable?.elements &&
      !usable?.box;
    return {
      look: look && (usable || look.parts) ? look : null,
      solid: full && !SEE_THROUGH.test(p.block) && !tube,
      tube,
      tubeTex: usable?.faces.north?.tex ?? null,
      liquid: /:(water|lava|bubble_column)$/.test(p.block),
      tint: /:(water|bubble_column)$/.test(p.block)
        ? WATER
        : p.block === "minecraft:redstone_wire"
          ? REDSTONE_TINT
          : GRASS,
      // An AE2 part that is not a cable (a terminal, a bus): a smaller box on the cable.
      part: p.block === "ae2:cable_bus" && !/cable$/.test(p.item ?? ""),
      color: blockColor(p.item ?? p.block),
    };
  });
  const at = new Map<number, number>();
  const key = (x: number, y: number, z: number) => (y * sz + z) * sx + x;
  for (const b of shown) at.set(key(b[0], b[1], b[2]), b[3]);
  const paletteAt = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return undefined;
    return at.get(key(x, y, z));
  };
  const solidAt = (x: number, y: number, z: number) => {
    const p = paletteAt(x, y, z);
    return p !== undefined && kinds[p]!.solid;
  };
  /** The sides a block joins, by looking at its neighbours. */
  const joined = (bx: number, by: number, bz: number, pi: number, dirs: Dir[]) =>
    dirs.filter((d) => {
      const n = NORMAL[d];
      const o = paletteAt(bx + n[0], by + n[1], bz + n[2]);
      return joins(
        s.palette[pi]!,
        o === undefined ? undefined : s.palette[o],
        o !== undefined && kinds[o]!.solid,
      );
    });

  const groups = new Map<string, FaceGroup>();
  const group = (tex: string | null, color: string, cross: boolean, liquid: boolean) => {
    const k = `${tex ?? color}|${cross ? "x" : ""}${liquid ? "l" : ""}`;
    let g = groups.get(k);
    if (!g) {
      g = {
        tex,
        ...(tex ? {} : { color }),
        ...(cross ? { cross: true as const } : {}),
        ...(liquid ? { liquid: true as const } : {}),
        positions: [],
        uvs: [],
        colors: [],
      };
      groups.set(k, g);
    }
    return g;
  };
  const ox = sx / 2;
  const oz = sz / 2;
  const push = (g: FaceGroup, pts: Vec[], uv: [number, number][], at: Vec, rgb: number[]) => {
    // Two triangles: 0 1 2, 0 2 3.
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const p = pts[i]!;
      g.positions.push(at[0] + p[0] / 16 - ox, at[1] + p[1] / 16, at[2] + p[2] / 16 - oz);
      g.uvs.push(uv[i]![0], uv[i]![1]);
      g.colors.push(rgb[0]!, rgb[1]!, rgb[2]!);
    }
  };

  for (const b of shown) {
    const [bx, by, bz, pi] = b;
    const k = kinds[pi]!;
    const p = s.palette[pi]!;
    const dim = opt.current !== undefined && by < opt.current ? DIM : 1;
    const pos: Vec = [bx, by, bz];
    const neighbourSolid = (d: Dir) => {
      const n = NORMAL[d];
      return solidAt(bx + n[0], by + n[1], bz + n[2]);
    };

    // A cable the pack's files do not draw: a plain tube, with an arm to each side it joins.
    if (k.tube) {
      const g = group(k.tubeTex, k.color, false, false);
      const boxes: number[][] = [
        k.part ? [3, 3, 3, 13, 13, 13] : [5.5, 5.5, 5.5, 10.5, 10.5, 10.5],
      ];
      const arm: Record<Dir, number[]> = {
        up: [5.5, 10.5, 5.5, 10.5, 16, 10.5],
        down: [5.5, 0, 5.5, 10.5, 5.5, 10.5],
        north: [5.5, 5.5, 0, 10.5, 10.5, 5.5],
        south: [5.5, 5.5, 10.5, 10.5, 10.5, 16],
        east: [10.5, 5.5, 5.5, 16, 10.5, 10.5],
        west: [0, 5.5, 5.5, 5.5, 10.5, 10.5],
      };
      for (const d of joined(bx, by, bz, pi, [...DIRS])) boxes.push(arm[d]);
      for (const box of boxes)
        for (const face of DIRS) {
          const q = faceQuad(face, box);
          push(g, q.p, q.uv, pos, [SHADE[face] * dim, SHADE[face] * dim, SHADE[face] * dim]);
        }
      continue;
    }

    // Its state: the structure's properties, and for a block that joins its neighbours, the sides
    // the structure leaves out, from what is next to it.
    const props = { ...(p.props ?? {}) };
    const connect = k.look?.connect;
    if (connect) {
      const open = (Object.keys(connect) as Dir[]).filter((d) => props[d] === undefined);
      const on = new Set(joined(bx, by, bz, pi, open));
      for (const d of open) {
        const values = connect[d]!;
        const yes = values.find((v) => v !== "false" && v !== "none") ?? "true";
        const no = values.includes("none") ? "none" : "false";
        // A wall's "up" is its post, shown unless the structure says otherwise.
        props[d] = on.has(d) || (d === "up" && family(p.block) === "wall") ? yes : no;
      }
    }
    const pieces: Piece[] = [];
    if (k.look?.parts)
      for (const part of partsFor(k.look, props)) {
        const m = k.look.models[part.m];
        if (drawable(m)) pieces.push({ model: m, x: part.x ?? 0, y: part.y ?? 0 });
      }
    if (k.look && !pieces.length) {
      // The variant for its state; else, when that one has nothing to draw (a formed multiblock's
      // custom model) or no part holds, the first variant that has.
      const v = variantFor(k.look, props);
      const pick =
        v && drawable(k.look.models[v.m])
          ? v
          : k.look.variants.find((x) => drawable(k.look!.models[x.m]));
      if (pick) pieces.push({ model: k.look.models[pick.m]!, x: pick.x ?? 0, y: pick.y ?? 0 });
    }

    // No look at all: a plain cube of its colour.
    if (!pieces.length) {
      for (const face of DIRS) {
        if (neighbourSolid(face)) continue;
        const g = group(null, k.color, false, k.liquid);
        const q = faceQuad(face, FULL);
        push(g, q.p, q.uv, pos, [SHADE[face] * dim, SHADE[face] * dim, SHADE[face] * dim]);
      }
      continue;
    }

    for (const piece of pieces) {
      const m = piece.model;
      if (m.cross) {
        const f = m.faces.north;
        const g = group(f?.tex ?? null, k.color, true, false);
        const tint = f?.tint ? GRASS : [1, 1, 1];
        const rgb = tint.map((c) => c * 0.9 * dim);
        const uv: [number, number][] = [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ];
        push(
          g,
          [
            [0.8, 0, 0.8],
            [15.2, 0, 15.2],
            [15.2, 16, 15.2],
            [0.8, 16, 0.8],
          ],
          uv,
          pos,
          rgb,
        );
        push(
          g,
          [
            [15.2, 0, 0.8],
            [0.8, 0, 15.2],
            [0.8, 16, 15.2],
            [15.2, 16, 0.8],
          ],
          uv,
          pos,
          rgb,
        );
        continue;
      }

      // The model's own boxes, each face with its uv, hidden where its cullface side is covered.
      if (m.elements?.length) {
        for (const e of m.elements) {
          const box = [...e.from, ...e.to];
          for (const face of DIRS) {
            const f = e.faces[face];
            if (!f || SKIP_TEX.has(f.tex)) continue;
            if (f.cull && neighbourSolid(turnDir(f.cull, piece.x, piece.y))) continue;
            const out = turnDir(face, piece.x, piece.y);
            const g = group(f.tex, k.color, false, k.liquid);
            const tint = f.tint ? k.tint : [1, 1, 1];
            const rgb = tint.map((c) => c * SHADE[out] * dim);
            const q = faceQuad(face, box);
            const uv = elementUvs(face, q.p, f.uv, f.rot);
            const pts = q.p.map((pt) => turn(e.rot ? spin(pt, e.rot) : pt, piece.x, piece.y));
            push(g, pts, uv, pos, rgb);
          }
        }
        continue;
      }

      const box = m.box ?? FULL;
      const full = box === FULL;
      for (const face of DIRS) {
        const out = turnDir(face, piece.x, piece.y);
        // A full block's face against a full, solid neighbour is never seen.
        if (full && neighbourSolid(out)) continue;
        const look = m.faces[face];
        const tex = look?.tex ?? null;
        const g = group(tex, k.color, false, k.liquid);
        const tint = look?.tint ? k.tint : [1, 1, 1];
        const rgb = tint.map((c) => c * SHADE[out] * dim);
        const q = faceQuad(face, box);
        push(
          g,
          q.p.map((pt) => turn(pt, piece.x, piece.y)),
          q.uv,
          pos,
          rgb,
        );
      }
    }
  }
  return [...groups.values()];
}

/** A layer's blocks by name, most first: what to place in that step. */
export function layerParts(
  s: Pick<Structure, "blocks">,
  names: string[],
  layer: number,
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const b of s.blocks) {
    if (b[1] !== layer) continue;
    const n = names[b[3]] ?? "?";
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
