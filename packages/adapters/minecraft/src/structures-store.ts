// Builds in 3D in the database (5.11). `quests:import` writes how the pack's blocks look and their
// textures; the runner writes a build's structure from the owner's upload or capture. All three are
// shared game data, written with the owner connection only (the app role may read them).
import type { Db, Prisma } from "@questline/db";
import type { BlockIndex } from "./block-files";
import type { BlockLook } from "./blocks";
import type { Structure } from "./structure";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const CHUNK = 500;

/**
 * Where a build's structure comes from: the owner's "upload" or "capture", or the library's own
 * (library-cli.ts, 5.11.2): "library", a real build from an open-source project, with its `credit`;
 * "generated", drawn by Questline from the build's parts. "ai" (5.12): drawn by the AI, checked, then
 * accepted by the owner.
 */
export type StructureSource = "upload" | "capture" | "library" | "generated" | "ai";

/** Sources the library's import never replaces: the owner's own, and what the owner accepted. */
export const KEPT_SOURCES: readonly StructureSource[] = ["upload", "capture", "ai"];

/** Replaces a pack's block looks and textures with the ones read from its files. */
export async function importBlocks(
  db: Db,
  packId: string,
  index: Pick<BlockIndex, "blocks" | "textures">,
): Promise<{ blocks: number; textures: number }> {
  const blocks = [...index.blocks].map(([block, look]) => ({ packId, block, look: json(look) }));
  const textures = [...index.textures].map(([path, png]) => ({
    packId,
    path,
    png: new Uint8Array(png),
  }));
  await db.$transaction(
    async (tx) => {
      await tx.packBlock.deleteMany({ where: { packId } });
      await tx.packTexture.deleteMany({ where: { packId } });
      for (let i = 0; i < blocks.length; i += CHUNK)
        await tx.packBlock.createMany({ data: blocks.slice(i, i + CHUNK) });
      for (let i = 0; i < textures.length; i += CHUNK)
        await tx.packTexture.createMany({ data: textures.slice(i, i + CHUNK) });
    },
    { timeout: 600_000 },
  );
  return { blocks: blocks.length, textures: textures.length };
}

/** How the given blocks look, by block id. Blocks the pack does not describe are left out. */
export async function blockLooks(
  db: Pick<Db, "packBlock">,
  packId: string,
  blocks: string[],
): Promise<Record<string, BlockLook>> {
  if (!blocks.length) return {};
  const rows = await db.packBlock.findMany({
    where: { packId, block: { in: [...new Set(blocks)] } },
    select: { block: true, look: true },
  });
  return Object.fromEntries(rows.map((r) => [r.block, r.look as unknown as BlockLook]));
}

/** A texture's PNG, or null. */
export async function blockTexture(
  db: Pick<Db, "packTexture">,
  packId: string,
  path: string,
): Promise<Uint8Array | null> {
  const r = await db.packTexture.findUnique({
    where: { packId_path: { packId, path } },
    select: { png: true },
  });
  return r?.png ?? null;
}

export type StoredStructure = { structure: Structure; source: StructureSource; updatedAt: Date };

/** A build's structure, or null. */
export async function loadStructure(
  db: Pick<Db, "packStructure">,
  packId: string,
  key: string,
): Promise<StoredStructure | null> {
  const r = await db.packStructure.findUnique({ where: { packId_key: { packId, key } } });
  return r
    ? {
        structure: r.content as unknown as Structure,
        source: r.source as StructureSource,
        updatedAt: r.updatedAt,
      }
    : null;
}

/** The keys of the builds that have a structure. */
export async function structureKeys(db: Pick<Db, "packStructure">, packId: string) {
  const rows = await db.packStructure.findMany({ where: { packId }, select: { key: true } });
  return new Set(rows.map((r) => r.key));
}

/** Each build's structure source, by key. */
export async function structureSources(db: Pick<Db, "packStructure">, packId: string) {
  const rows = await db.packStructure.findMany({
    where: { packId },
    select: { key: true, source: true },
  });
  return new Map(rows.map((r) => [r.key, r.source as StructureSource]));
}

/** Writes a build's structure (the runner, with the owner connection). */
export async function publishStructure(
  db: Pick<Db, "packStructure">,
  packId: string,
  key: string,
  structure: Structure,
  source: StructureSource,
) {
  await db.packStructure.upsert({
    where: { packId_key: { packId, key } },
    create: { packId, key, content: json(structure), source },
    update: { content: json(structure), source },
  });
}

/**
 * After a pack update, once the builds are carried: copies the previous version's structures whose
 * build came along. Safe to run again.
 */
export async function carryStructures(db: Db, packId: string): Promise<number> {
  const pack = await db.knowledgePack.findUniqueOrThrow({
    where: { id: packId },
    select: { gameKey: true },
  });
  const previous = await db.knowledgePack.findFirst({
    where: { gameKey: pack.gameKey, id: { not: packId } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!previous) return 0;
  const [old, builds, have] = await Promise.all([
    db.packStructure.findMany({ where: { packId: previous.id } }),
    db.packBuild.findMany({ where: { packId }, select: { key: true } }),
    structureKeys(db, packId),
  ]);
  const keys = new Set(builds.map((b) => b.key));
  let n = 0;
  for (const r of old) {
    if (!keys.has(r.key) || have.has(r.key)) continue;
    await db.packStructure.create({
      data: { packId, key: r.key, content: json(r.content), source: r.source },
    });
    n++;
  }
  return n;
}
