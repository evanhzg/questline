// Reading how blocks look (5.11) from the pack's files: jars and asset folders. blocks.ts has the rules.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  blockParts,
  blockVariants,
  connectOf,
  modelLook,
  withNs,
  type BlockLook,
  type BlockPart,
  type BlockVariant,
  type ModelJson,
  type ModelLook,
  type ModelRef,
} from "./blocks";
import { openJar, type JarEntry } from "./jar";

/** Blocks whose texture the game tints by biome, with no tint index in their model. */
const TINTED = new Set(["minecraft:water", "minecraft:bubble_column"]);

// --- Reading the pack's files ----------------------------------------------------------------------

const BLOCKSTATE = /^assets\/([a-z0-9_.-]+)\/blockstates\/([a-z0-9_./-]+)\.json$/;
const MODEL = /^assets\/([a-z0-9_.-]+)\/models\/([a-z0-9_./-]+)\.json$/;
const TEXTURE = /^assets\/([a-z0-9_.-]+)\/textures\/([a-z0-9_./-]+)\.png$/;

/** Somewhere assets are read from: a jar, or a folder holding `assets/`. */
type Source = { names: string[]; read: (name: string) => Buffer | null; close: () => void };

function jarSource(path: string): Source {
  const jar = openJar(path);
  const byName = new Map<string, JarEntry>(jar.entries.map((e) => [e.name, e]));
  return {
    names: jar.entries.map((e) => e.name),
    read: (n) => {
      const e = byName.get(n);
      return e ? jar.bytes(e) : null;
    },
    close: jar.close,
  };
}

function dirSource(root: string): Source {
  const names: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      const r = rel ? `${rel}/${f}` : f;
      if (statSync(p).isDirectory()) walk(p, r);
      else names.push(r);
    }
  };
  if (existsSync(join(root, "assets"))) walk(join(root, "assets"), "assets");
  return {
    names,
    read: (n) => (existsSync(join(root, n)) ? readFileSync(join(root, n)) : null),
    close: () => {},
  };
}

export type BlockIndex = {
  blocks: Map<string, BlockLook>;
  textures: Map<string, Buffer>;
  /** Sources read, and ones that could not be. */
  read: number;
  unread: number;
};

/**
 * Every block's look, from the given asset sources in order (a later one wins, as resource packs do):
 * typically the client jar or a resource pack (for vanilla's own textures, which a server does not
 * have), then the pack's `mods/` jars, then its `kubejs/` assets. Only the textures faces use are kept.
 */
export function readBlockLooks(sources: string[]): BlockIndex {
  const states = new Map<string, unknown>();
  const models = new Map<string, ModelJson>();
  const textureAt = new Map<string, { source: number; name: string }>();
  let read = 0;
  let unread = 0;
  const open = (path: string): Source | null => {
    try {
      return statSync(path).isDirectory() ? dirSource(path) : jarSource(path);
    } catch {
      return null;
    }
  };
  const parse = (b: Buffer | null) => {
    if (!b) return null;
    try {
      return JSON.parse(b.toString("utf8")) as unknown;
    } catch {
      return null;
    }
  };

  sources.forEach((path, si) => {
    const src = open(path);
    if (!src) {
      unread++;
      return;
    }
    read++;
    try {
      for (const name of src.names) {
        let m = BLOCKSTATE.exec(name);
        if (m) {
          const j = parse(src.read(name));
          if (j) states.set(`${m[1]}:${m[2]}`, j);
          continue;
        }
        m = MODEL.exec(name);
        if (m) {
          const j = parse(src.read(name));
          if (j && typeof j === "object") models.set(`${m[1]}:${m[2]}`, j as ModelJson);
          continue;
        }
        m = TEXTURE.exec(name);
        if (m) textureAt.set(`${m[1]}:${m[2]}`, { source: si, name });
      }
    } finally {
      src.close();
    }
  });

  const lookOf = new Map<string, ModelLook>();
  const model = (name: string): ModelLook => {
    const have = lookOf.get(name);
    if (have) return have;
    const chain: { name: string; json: ModelJson | null }[] = [];
    let n: string | undefined = name;
    while (n && chain.length < 20 && !chain.some((c) => c.name === n)) {
      const json: ModelJson | null = models.get(n) ?? null;
      chain.push({ name: n, json });
      n = json?.parent ? withNs(json.parent) : undefined;
    }
    const look = modelLook(chain);
    lookOf.set(name, look);
    return look;
  };

  const blocks = new Map<string, BlockLook>();
  const wanted = new Set<string>();
  for (const [block, json] of states) {
    const list = blockVariants(json);
    if (!list.length) continue;
    const names: string[] = [];
    const index = (ref: ModelRef) => {
      const name = withNs(ref.model!);
      let m = names.indexOf(name);
      if (m < 0) {
        m = names.length;
        names.push(name);
      }
      return m;
    };
    const turns = (ref: ModelRef) => ({
      ...(ref.x ? { x: ref.x } : {}),
      ...(ref.y ? { y: ref.y } : {}),
    });
    const variants: BlockVariant[] = list.map(({ when, ref }) => ({
      when,
      m: index(ref),
      ...turns(ref),
    }));
    // A multipart block's every part (5.11.6), and the sides its states join on.
    const parts: BlockPart[] = blockParts(json).map(({ when, ref }) => ({
      ...(when ? { when } : {}),
      m: index(ref),
      ...turns(ref),
    }));
    const connect = connectOf(parts, variants);
    const looks = names.map((n) => {
      const l = model(n);
      if (!TINTED.has(block)) return l;
      return {
        ...l,
        faces: Object.fromEntries(
          Object.entries(l.faces).map(([d, f]) => [d, { ...f, tint: true as const }]),
        ),
      };
    });
    for (const l of looks) {
      for (const f of Object.values(l.faces)) wanted.add(f.tex);
      for (const e of l.elements ?? []) for (const f of Object.values(e.faces)) wanted.add(f.tex);
    }
    blocks.set(block, {
      models: looks,
      variants,
      ...(parts.length > 1 ? { parts } : {}),
      ...(connect ? { connect } : {}),
    });
  }

  // The textures used, read again from the source that won for each.
  const textures = new Map<string, Buffer>();
  const bySource = new Map<number, { tex: string; name: string }[]>();
  for (const tex of wanted) {
    const at = textureAt.get(tex);
    if (at) bySource.set(at.source, [...(bySource.get(at.source) ?? []), { tex, name: at.name }]);
  }
  for (const [si, list] of bySource) {
    const src = open(sources[si]!);
    if (!src) continue;
    try {
      for (const { tex, name } of list) {
        const b = src.read(name);
        if (b) textures.set(tex, b);
      }
    } finally {
      src.close();
    }
  }
  return { blocks, textures, read, unread };
}

/** The asset sources of a pack folder: given extras first, then its mods' jars, then its KubeJS assets. */
export function assetSources(dir: string, extra: string[] = []): string[] {
  const mods = join(dir, "mods");
  const jars = existsSync(mods)
    ? readdirSync(mods)
        .filter((f) => f.endsWith(".jar"))
        .sort()
        .map((f) => join(mods, f))
    : [];
  const kube = join(dir, "kubejs");
  return [...extra, ...jars, ...(existsSync(join(kube, "assets")) ? [kube] : [])];
}
