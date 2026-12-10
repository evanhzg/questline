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

/** One face of a model element (5.11.6): its texture, the part of it shown, how it is turned. */
export type ElementFace = {
  tex: string;
  /** [u1, v1, u2, v2] in pixels of the texture, v down from the top. Unset: from the element's box. */
  uv?: [number, number, number, number];
  /** The texture turned clockwise: 90, 180 or 270. */
  rot?: number;
  tint?: true;
  /** Hidden when a full block is on this side of the block. */
  cull?: Dir;
};

/** One box of a model, as the model file has it (sixteenths), with its faces. */
export type ElementLook = {
  from: [number, number, number];
  to: [number, number, number];
  faces: Partial<Record<Dir, ElementFace>>;
  /** Turned around one axis through `origin`, in degrees. */
  rot?: { origin: [number, number, number]; axis: "x" | "y" | "z"; angle: number };
};

export type ModelLook = {
  faces: Partial<Record<Dir, FaceLook>>;
  /** The box it fills, in sixteenths: [x1, y1, z1, x2, y2, z2]. Unset: the whole block. */
  box?: [number, number, number, number, number, number];
  /** Drawn as two crossed planes (flowers, saplings, crops) with the north face's texture. */
  cross?: true;
  /**
   * The model's own boxes (5.11.6), when it has some and not too many: drawn instead of `faces` and
   * `box`, which stay for a viewer that does not know them.
   */
  elements?: ElementLook[];
};

/** A multipart condition (5.11.6): properties ("a|b" for either), or any or all of several. */
export type When = Record<string, string> | { OR: When[] } | { AND: When[] };

/** A part of a multipart block: drawn when its condition holds (always, without one). */
export type BlockPart = { when?: When; m: number; x?: number; y?: number };
export type BlockVariant = {
  /** The properties this variant is for; {} matches any state. */
  when: Record<string, string>;
  /** The model, by index in `models`. */
  m: number;
  /** Turns, in degrees: x first, then y (clockwise seen from above), as in a blockstate file. */
  x?: number;
  y?: number;
};
export type BlockLook = {
  models: ModelLook[];
  /** For a multipart block, its base part only (what 5.11.0 drew). */
  variants: BlockVariant[];
  /** A multipart block's parts (5.11.6): fences, panes, pipes, redstone. */
  parts?: BlockPart[];
  /**
   * The sides it joins its neighbours on (5.11.6), with the values its files give each: north
   * ["true", "false"] for a fence, ["side", "up", "none"] for redstone. The viewer sets the ones a
   * structure leaves out from what is next to the block.
   */
  connect?: Partial<Record<Dir, string[]>>;
};

type Face = {
  texture?: string;
  tintindex?: number;
  uv?: number[];
  rotation?: number;
  cullface?: string;
};
type Element = {
  from?: number[];
  to?: number[];
  faces?: Partial<Record<Dir, Face>>;
  rotation?: { origin?: number[]; axis?: string; angle?: number };
};

/** Models with more boxes than this are drawn as one box: the page has thousands of blocks to show. */
export const MAX_ELEMENTS = 64;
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
      return fillIn(look, particle());
    }
    const own = elementLooks(elements, tex);
    // One full cube is drawn as well, and as cheaply, without its elements.
    const plainCube =
      own.length === 1 &&
      own[0]!.from.every((v) => v === 0) &&
      own[0]!.to.every((v) => v === 16) &&
      !own[0]!.rot &&
      DIRS.every((d) => !own[0]!.faces[d]?.uv && !own[0]!.faces[d]?.rot);
    if (own.length && own.length <= MAX_ELEMENTS && !plainCube) look.elements = own;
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

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const triple = (v: unknown, d: number): [number, number, number] =>
  Array.isArray(v) && v.length === 3 ? [num(v[0], d), num(v[1], d), num(v[2], d)] : [d, d, d];

/** A model's elements as the viewer draws them: faces whose texture resolves, the rest left out. */
function elementLooks(
  elements: Element[],
  tex: (ref: string | undefined) => string | null,
): ElementLook[] {
  const out: ElementLook[] = [];
  for (const e of elements) {
    const faces: ElementLook["faces"] = {};
    for (const d of DIRS) {
      const f = e.faces?.[d];
      const t = f ? tex(f.texture) : null;
      if (!f || !t) continue;
      const face: ElementFace = { tex: t };
      if (Array.isArray(f.uv) && f.uv.length === 4 && f.uv.every((v) => typeof v === "number"))
        face.uv = f.uv as [number, number, number, number];
      const rot = num(f.rotation, 0);
      if (rot === 90 || rot === 180 || rot === 270) face.rot = rot;
      if (f.tintindex !== undefined) face.tint = true;
      const cull = f.cullface === "bottom" ? "down" : f.cullface === "top" ? "up" : f.cullface;
      if (cull && (DIRS as readonly string[]).includes(cull)) face.cull = cull as Dir;
      faces[d] = face;
    }
    if (!Object.keys(faces).length) continue;
    const el: ElementLook = { from: triple(e.from, 0), to: triple(e.to, 16), faces };
    const r = e.rotation;
    const angle = num(r?.angle, 0);
    if (r && angle && (r.axis === "x" || r.axis === "y" || r.axis === "z"))
      el.rot = { origin: triple(r.origin, 8), axis: r.axis, angle };
    out.push(el);
  }
  return out;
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

/** A multipart condition from a blockstate file, values as strings; null when it does not read. */
function whenOf(raw: unknown, depth = 0): When | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || depth > 4) return null;
  const r = raw as Record<string, unknown>;
  for (const k of ["OR", "AND"] as const)
    if (Array.isArray(r[k])) {
      const list = (r[k] as unknown[]).map((x) => whenOf(x, depth + 1));
      return list.every(Boolean) ? ({ [k]: list as When[] } as When) : null;
    }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r))
    if (typeof v === "string" || typeof v === "boolean" || typeof v === "number")
      out[k] = String(v);
  return out;
}

/** A multipart blockstate's parts, each with its first model and its condition; [] for a variants file. */
export function blockParts(json: unknown): { when?: When; ref: ModelRef }[] {
  const parts = (json as { multipart?: { when?: unknown; apply?: unknown }[] })?.multipart;
  if (!Array.isArray(parts)) return [];
  return parts.flatMap((p) => {
    const ref = first(p?.apply);
    if (!ref?.model) return [];
    if (p.when === undefined) return [{ ref }];
    const when = whenOf(p.when);
    return when ? [{ when, ref }] : [];
  });
}

/** Whether a multipart condition holds for a state. A property the state leaves out holds only "false" or "none". */
export function whenHolds(when: When | undefined, props: Record<string, string>): boolean {
  if (!when) return true;
  if ("OR" in when && Array.isArray(when.OR)) return when.OR.some((w) => whenHolds(w, props));
  if ("AND" in when && Array.isArray(when.AND)) return when.AND.every((w) => whenHolds(w, props));
  return Object.entries(when as Record<string, string>).every(([k, v]) => {
    const want = v.split("|");
    const have = props[k];
    return have === undefined
      ? want.includes("false") || want.includes("none")
      : want.includes(have);
  });
}

const JOIN_VALUES = new Set(["true", "false", "none", "side", "up", "low", "tall"]);

/** The sides a block's states join on, with the values each takes, from its parts and variants. */
export function connectOf(
  parts: { when?: When }[],
  variants: { when: Record<string, string> }[],
): Partial<Record<Dir, string[]>> | undefined {
  const out: Partial<Record<Dir, Set<string>>> = {};
  const add = (k: string, v: string) => {
    if (!(DIRS as readonly string[]).includes(k)) return;
    const d = k as Dir;
    for (const x of v.split("|")) (out[d] ??= new Set()).add(x);
  };
  const walk = (w: When | undefined) => {
    if (!w) return;
    if ("OR" in w && Array.isArray(w.OR)) return w.OR.forEach(walk);
    if ("AND" in w && Array.isArray(w.AND)) return w.AND.forEach(walk);
    for (const [k, v] of Object.entries(w as Record<string, string>)) add(k, v);
  };
  parts.forEach((p) => walk(p.when));
  for (const v of variants) for (const [k, x] of Object.entries(v.when)) add(k, x);
  // A side is a join when its values say joined or not (a fence's files name only "true").
  const joins = Object.entries(out).filter(([, vs]) => [...vs!].every((v) => JOIN_VALUES.has(v)));
  return joins.length
    ? Object.fromEntries(
        joins.map(([d, vs]) => [
          d,
          vs!.has("none") || vs!.has("false") ? [...vs!] : [...vs!, "false"],
        ]),
      )
    : undefined;
}

/** The parts of a multipart block drawn for a state. */
export function partsFor(look: BlockLook, props: Record<string, string> = {}): BlockPart[] {
  return (look.parts ?? []).filter((p) => whenHolds(p.when, props));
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
