// How blocks look (5.11), for the 3D viewer: each block's blockstate variants, and for each model the
// texture of each face and the box it fills. Read from the pack's files at import (the mods' jars, the
// pack's KubeJS assets, and any client jar or resource pack given), never from the running game.
//
// A model's faces come from its elements when it or a parent has them, else from what the common vanilla
// parents (cube_all, cube_column, orientable, slab...) put on each face, else from its particle texture.
// Every block is drawn as one box (the union of its elements) or, for plants, two crossed planes.
// Pure: block-files.ts reads the files.

export const DIRS = ["up", "down", "north", "south", "east", "west"] as const;
export type Dir = (typeof DIRS)[number];

export type FaceLook = { tex: string; tint?: true };
export type ModelLook = {
  faces: Partial<Record<Dir, FaceLook>>;
  /** The box it fills, in sixteenths: [x1, y1, z1, x2, y2, z2]. Unset: the whole block. */
  box?: [number, number, number, number, number, number];
  /** Drawn as two crossed planes (flowers, saplings, crops) with the north face's texture. */
  cross?: true;
};
export type BlockVariant = {
  /** The properties this variant is for; {} matches any state. */
  when: Record<string, string>;
  /** The model, by index in `models`. */
  m: number;
  /** Turns, in degrees: x first, then y (clockwise seen from above), as in a blockstate file. */
  x?: number;
  y?: number;
};
export type BlockLook = { models: ModelLook[]; variants: BlockVariant[] };

type Face = { texture?: string; tintindex?: number };
type Element = {
  from?: number[];
  to?: number[];
  faces?: Partial<Record<Dir, Face>>;
};
export type ModelJson = {
  parent?: string;
  textures?: Record<string, string>;
  elements?: Element[];
};

/** "block/stone" is "minecraft:block/stone". */
export const withNs = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);

/** What the common vanilla parents put on each face, when their own files are not at hand. */
const ALL = (v: string): Record<Dir, string> => ({
  up: v,
  down: v,
  north: v,
  south: v,
  east: v,
  west: v,
});
const SIDES = (top: string, bottom: string, side: string): Record<Dir, string> => ({
  up: top,
  down: bottom,
  north: side,
  south: side,
  east: side,
  west: side,
});
type Builtin = {
  faces: Partial<Record<Dir, string>>;
  box?: ModelLook["box"];
  cross?: true;
  tint?: true;
};
const BUILTIN: Record<string, Builtin> = {
  cube_all: { faces: ALL("#all") },
  cube_mirrored_all: { faces: ALL("#all") },
  cube: {
    faces: {
      up: "#up",
      down: "#down",
      north: "#north",
      south: "#south",
      east: "#east",
      west: "#west",
    },
  },
  cube_column: { faces: SIDES("#end", "#end", "#side") },
  cube_column_horizontal: { faces: SIDES("#end", "#end", "#side") },
  cube_column_mirrored: { faces: SIDES("#end", "#end", "#side") },
  cube_bottom_top: { faces: SIDES("#top", "#bottom", "#side") },
  cube_top: { faces: SIDES("#top", "#side", "#side") },
  orientable: { faces: { ...SIDES("#top", "#top", "#side"), north: "#front" } },
  orientable_with_bottom: { faces: { ...SIDES("#top", "#bottom", "#side"), north: "#front" } },
  orientable_vertical: { faces: { ...ALL("#side"), up: "#front" } },
  leaves: { faces: ALL("#all"), tint: true },
  cross: { faces: { north: "#cross" }, cross: true },
  tinted_cross: { faces: { north: "#cross" }, cross: true, tint: true },
  slab: { faces: SIDES("#top", "#bottom", "#side"), box: [0, 0, 0, 16, 8, 16] },
  slab_top: { faces: SIDES("#top", "#bottom", "#side"), box: [0, 8, 0, 16, 16, 16] },
  stairs: { faces: SIDES("#top", "#bottom", "#side") },
  inner_stairs: { faces: SIDES("#top", "#bottom", "#side") },
  outer_stairs: { faces: SIDES("#top", "#bottom", "#side") },
  carpet: { faces: ALL("#wool"), box: [0, 0, 0, 16, 1, 16] },
  pressure_plate_up: { faces: ALL("#texture"), box: [1, 0, 1, 15, 1, 15] },
  pressure_plate_down: { faces: ALL("#texture"), box: [1, 0, 1, 15, 0.5, 15] },
  button: { faces: ALL("#texture"), box: [5, 0, 6, 11, 2, 10] },
  template_torch: { faces: ALL("#torch"), box: [7, 0, 7, 9, 10, 9] },
  template_glass_pane_post: { faces: ALL("#pane"), box: [7, 0, 7, 9, 16, 9] },
  fence_post: { faces: ALL("#texture"), box: [6, 0, 6, 10, 16, 10] },
  template_wall_post: { faces: ALL("#wall"), box: [4, 0, 4, 12, 16, 12] },
};

/** A block model's look, from its chain of parents (child first). */
export function modelLook(chain: { name: string; json: ModelJson | null }[]): ModelLook {
  const textures: Record<string, string> = {};
  for (const m of [...chain].reverse()) Object.assign(textures, m.json?.textures ?? {});
  const tex = (ref: string | undefined): string | null => {
    let r = ref;
    for (let i = 0; i < 8 && r?.startsWith("#"); i++) r = textures[r.slice(1)];
    return r && !r.startsWith("#") ? withNs(r) : null;
  };
  const particle = () => tex("#particle");

  const elements = chain.find((m) => m.json?.elements?.length)?.json?.elements;
  if (elements) {
    const box: [number, number, number, number, number, number] = [16, 16, 16, 0, 0, 0];
    const faces: ModelLook["faces"] = {};
    const reach: Partial<Record<Dir, number>> = {};
    for (const e of elements) {
      const from = e.from ?? [0, 0, 0];
      const to = e.to ?? [16, 16, 16];
      for (let a = 0; a < 3; a++) {
        box[a] = Math.min(box[a]!, from[a]!, to[a]!);
        box[a + 3] = Math.max(box[a + 3]!, from[a]!, to[a]!);
      }
      // Each side shows the face of the element that reaches furthest that way.
      const far: Record<Dir, number> = {
        up: to[1]!,
        down: -from[1]!,
        north: -from[2]!,
        south: to[2]!,
        east: to[0]!,
        west: -from[0]!,
      };
      for (const d of DIRS) {
        const f = e.faces?.[d];
        const t = f ? tex(f.texture) : null;
        if (!t || (reach[d] !== undefined && reach[d]! >= far[d])) continue;
        reach[d] = far[d];
        faces[d] = f!.tintindex !== undefined ? { tex: t, tint: true } : { tex: t };
      }
    }
    const look: ModelLook = { faces };
    const full = box.every((v, i) => v === (i < 3 ? 0 : 16));
    if (!full && box[3]! > box[0]! && box[4]! >= box[1]! && box[5]! > box[2]!) look.box = box;
    if (chain.some((m) => /:block\/(tinted_)?cross$/.test(m.name))) {
      look.cross = true;
      delete look.box;
    }
    return fillIn(look, particle());
  }

  // No elements anywhere: a known vanilla parent says which texture goes where.
  for (const m of chain) {
    const b = BUILTIN[m.name.replace(/^minecraft:block\//, "")];
    if (!m.name.startsWith("minecraft:block/") || !b) continue;
    const faces: ModelLook["faces"] = {};
    for (const [d, ref] of Object.entries(b.faces) as [Dir, string][]) {
      const t = tex(ref);
      if (t) faces[d] = b.tint ? { tex: t, tint: true } : { tex: t };
    }
    return fillIn(
      { faces, ...(b.box ? { box: b.box } : {}), ...(b.cross ? { cross: true } : {}) },
      particle(),
    );
  }
  return fillIn({ faces: {} }, particle());
}

/** Faces left without a texture take the particle texture, else the first face found. */
function fillIn(look: ModelLook, particle: string | null): ModelLook {
  if (look.cross) {
    if (!look.faces.north && particle) look.faces.north = { tex: particle };
    return look;
  }
  const any = particle ? { tex: particle } : DIRS.map((d) => look.faces[d]).find(Boolean);
  if (!any) return look;
  for (const d of DIRS) look.faces[d] ??= any;
  return look;
}

/** "facing=north,lit=false" as properties; "" is {}. */
export function parseWhen(key: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of key.split(",")) {
    const [k, v] = part.split("=");
    if (k && v !== undefined) out[k.trim()] = v.trim();
  }
  return out;
}

export type ModelRef = { model?: string; x?: number; y?: number };
const first = (v: unknown): ModelRef | null =>
  (Array.isArray(v) ? v[0] : v) && typeof (Array.isArray(v) ? v[0] : v) === "object"
    ? ((Array.isArray(v) ? v[0] : v) as ModelRef)
    : null;

/** A blockstate file's variants, as model names with their turns. A multipart block shows its base part. */
export function blockVariants(json: unknown): { when: Record<string, string>; ref: ModelRef }[] {
  const j = json as {
    variants?: Record<string, unknown>;
    multipart?: { when?: unknown; apply?: unknown }[];
  };
  if (j?.variants && typeof j.variants === "object")
    return Object.entries(j.variants).flatMap(([k, v]) => {
      const ref = first(v);
      return ref?.model ? [{ when: parseWhen(k), ref }] : [];
    });
  if (Array.isArray(j?.multipart)) {
    const part = j.multipart.find((p) => !p.when) ?? j.multipart[0];
    const ref = first(part?.apply);
    return ref?.model ? [{ when: {}, ref }] : [];
  }
  return [];
}

/** The variant of a block's look for a state: the one whose properties all match, the most specific. */
export function variantFor(
  look: BlockLook,
  props: Record<string, string> = {},
): BlockVariant | null {
  let best: BlockVariant | null = null;
  let bestN = -1;
  for (const v of look.variants) {
    const keys = Object.keys(v.when);
    if (!keys.every((k) => props[k] === undefined || props[k] === v.when[k])) continue;
    const n = keys.filter((k) => props[k] === v.when[k]).length;
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}
