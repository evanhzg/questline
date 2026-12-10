// The 3D viewer's geometry (5.11), with no three.js in it so it can be tested: each block's model turned
// as its blockstate says, its faces gathered by texture, faces a full neighbour hides left out. Faces
// carry Minecraft's flat shading (top bright, sides darker) in their colour, so the viewer needs no lights.
import {
  DIRS,
  variantFor,
  type BlockLook,
  type Dir,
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

/** The faces to draw, grouped by texture. Positions are in blocks, centred on the structure. */
export function structureFaces(
  s: Structure,
  looks: Record<string, BlockLook>,
  opt: MeshOptions = {},
): FaceGroup[] {
  const [sx, sy, sz] = s.size;
  const shown = s.blocks.filter((b) => opt.upTo === undefined || b[1] <= opt.upTo);
  // What each palette entry draws: its model and turns, or null for a plain cube.
  const drawn = s.palette.map((p) => {
    const look = looks[p.block];
    const v = look ? variantFor(look, p.props) : null;
    const model: ModelLook | null = v ? (look!.models[v.m] ?? null) : null;
    const usable = model && Object.keys(model.faces).length ? model : null;
    const full = !usable || (!usable.box && !usable.cross);
    return {
      model: usable,
      x: v?.x ?? 0,
      y: v?.y ?? 0,
      solid: full && !SEE_THROUGH.test(p.block),
      liquid: /:(water|lava|bubble_column)$/.test(p.block),
      color: blockColor(p.block),
    };
  });
  const at = new Map<number, number>();
  const key = (x: number, y: number, z: number) => (y * sz + z) * sx + x;
  for (const b of shown) at.set(key(b[0], b[1], b[2]), b[3]);
  const solidAt = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return false;
    const p = at.get(key(x, y, z));
    return p !== undefined && drawn[p]!.solid;
  };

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
    const d = drawn[pi]!;
    const dim = opt.current !== undefined && by < opt.current ? DIM : 1;
    const pos: Vec = [bx, by, bz];
    if (d.model?.cross) {
      const f = d.model.faces.north;
      const g = group(f?.tex ?? null, d.color, true, false);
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
    const box = d.model?.box ?? FULL;
    const full = box === FULL;
    for (const face of DIRS) {
      const out = turnDir(face, d.x, d.y);
      const n = NORMAL[out];
      // A full block's face against a full, solid neighbour is never seen.
      if (full && solidAt(bx + n[0], by + n[1], bz + n[2])) continue;
      const look = d.model?.faces[face];
      const tex = look?.tex ?? null;
      const g = group(tex, d.color, false, d.liquid);
      const tint = look?.tint ? (d.liquid ? WATER : GRASS) : [1, 1, 1];
      const rgb = tint.map((c) => c * SHADE[out] * dim);
      const q = faceQuad(face, box);
      push(
        g,
        q.p.map((p) => turn(p, d.x, d.y)),
        q.uv,
        pos,
        rgb,
      );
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
