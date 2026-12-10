// Builds in 3D (5.11), the website's side: the owner sends a build's structure (a structure file
// uploaded here, or a capture from Questline Link's /ql capture), kept on the owner's account until the
// runner checks it again and publishes it for everyone. The viewer's data comes from the shared tables.
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import {
  asStructureOps,
  checkStructure,
  humanize,
  isGzip,
  itemOf,
  materials,
  readNbt,
  STRUCTURE_LIMITS,
  structureFromNbt,
  type BlockLook,
  type Structure,
} from "@questline/minecraft";
import { itemNames } from "@questline/minecraft/builds-store";
import {
  blockLooks,
  loadStructure,
  type StructureSource,
} from "@questline/minecraft/structures-store";
import { mayExport } from "./situation";

/** A structure file is small: a 64³ build packs well under this. nginx takes 1 MB. */
export const MAX_FILE = 1024 * 1024;
const MAX_UNPACKED = 32 * 1024 * 1024;

/** Only the owner sends structures: the runner works for the owner, and publishes for everyone. */
export const maySendStructures = mayExport;

/** A structure file's bytes as a checked structure, or why not. */
export function structureFromFile(bytes: Uint8Array): { structure: Structure } | { error: string } {
  if (bytes.length > MAX_FILE) return { error: "the file is over 1 MB" };
  let raw: unknown;
  try {
    const nbt = isGzip(bytes) ? gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED }) : bytes;
    raw = structureFromNbt(readNbt(nbt));
  } catch (err) {
    return {
      error: `not a structure file (${err instanceof Error ? err.message : "unreadable"}): save one with a structure block`,
    };
  }
  return checkStructure(raw);
}

const L = STRUCTURE_LIMITS;
const coord = z
  .number()
  .int()
  .min(0)
  .max(L.side - 1);

/** What Questline Link sends for /ql capture (docs/structure-format.md). */
export const captureInput = z
  .object({
    build: z.string().min(1).max(60),
    player: z.string().max(40).optional(),
    format: z.literal(1),
    size: z.tuple([z.number().int(), z.number().int(), z.number().int()]),
    palette: z
      .array(
        z
          .object({
            block: z.string().max(120),
            props: z.record(z.string().max(32), z.string().max(L.value)).optional(),
          })
          .strict(),
      )
      .max(L.palette),
    blocks: z.array(z.tuple([coord, coord, coord, z.number().int().min(0)])).max(L.blocks),
  })
  .strict();
export type CaptureInput = z.infer<typeof captureInput>;

export type SendResult = { ok: true; id: string } | { ok: false; error: string; status: number };

/** Keeps a structure for the runner, when the build is in the current pack's library. */
export async function recordStructure(
  db: Db,
  accountId: string,
  packId: string,
  input: { build: string; source: "upload" | "capture"; label: string | null; raw: unknown },
): Promise<SendResult> {
  const build = await db.packBuild.findUnique({
    where: { packId_key: { packId, key: input.build } },
    select: { key: true },
  });
  if (!build) return { ok: false, error: `no build "${input.build}" in the library`, status: 404 };
  const checked = checkStructure(input.raw);
  if ("error" in checked) return { ok: false, error: checked.error, status: 400 };
  // A credit is the library's own (5.11.2): an owner's file is theirs.
  const { credit: _credit, ...structure } = checked.structure;
  const row = await asAccount(db, accountId, (tx) =>
    tx.structureUpload.create({
      data: {
        accountId,
        packId,
        buildKey: input.build,
        source: input.source,
        label: input.label,
        content: structure as unknown as object,
      },
      select: { id: true },
    }),
  );
  return { ok: true, id: row.id };
}

/** The account's newest upload for a build that is not published yet: waiting, or turned down. */
export async function lastUpload(db: Db, accountId: string, packId: string, build: string) {
  return asAccount(db, accountId, (tx) =>
    tx.structureUpload.findFirst({
      where: { accountId, packId, buildKey: build, status: { not: "published" } },
      orderBy: { createdAt: "desc" },
      select: { status: true, note: true, source: true, label: true, createdAt: true },
    }),
  );
}

/** A material of the structure, named from the pack's items. */
export type StructureMaterial = { item: string; name: string; count: number };

/** What the viewer needs: the structure, how its blocks look, and what to gather. */
export type StructureView = {
  structure: Structure;
  source: StructureSource;
  updatedAt: string;
  looks: Record<string, BlockLook>;
  materials: StructureMaterial[];
  /** Each palette entry's item name, for the layer lists. */
  names: string[];
};

export async function loadStructureView(
  db: Db,
  packId: string,
  key: string,
): Promise<StructureView | null> {
  const s = await loadStructure(db, packId, key);
  return s ? structureView(db, packId, s) : null;
}

/** The viewer's data for a structure: how its blocks look, what to gather, each palette entry's name. */
export async function structureView(
  db: Db,
  packId: string,
  s: { structure: Structure; source: StructureSource; updatedAt: Date },
): Promise<StructureView> {
  const blocks = s.structure.palette.map((p) => p.block);
  // What each palette entry is called: the item it stands for, else the item that places it.
  const shownAs = s.structure.palette.map((p) => p.item ?? itemOf(p.block) ?? p.block);
  const mats = materials(s.structure);
  const items = [...new Set([...mats.map((m) => m.item), ...shownAs])];
  const [looks, names] = await Promise.all([
    blockLooks(db, packId, blocks),
    itemNames(db, packId, items),
  ]);
  const name = (id: string) => names.get(id) ?? humanize(id);
  return {
    structure: s.structure,
    source: s.source,
    updatedAt: s.updatedAt.toISOString(),
    looks,
    materials: mats.map((m) => ({ ...m, name: name(m.item) })),
    names: shownAs.map(name),
  };
}

// --- The AI's models (5.12) --------------------------------------------------------------------------

/** An AI model waiting for the owner's answer. */
export type WaitingStructure = {
  id: string;
  key: string;
  title: string;
  replaces: "none" | "row" | "drawn";
  about: string;
  blocks: number;
  size: [number, number, number];
  createdAt: string;
};

/** The AI's models waiting for this account's answer, for a pack, oldest first. */
export const waitingStructures = (
  db: Db,
  accountId: string,
  packId: string,
): Promise<(WaitingStructure & { structure: Structure })[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.proposal.findMany({
      where: { accountId, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      select: { id: true, ops: true, createdAt: true },
    });
    return rows.flatMap((r) => {
      const o = asStructureOps(r.ops);
      if (!o || o.packId !== packId) return [];
      return [
        {
          id: r.id,
          key: o.key,
          title: o.title,
          replaces: o.replaces,
          about: o.about,
          blocks: o.structure.blocks.length,
          size: o.structure.size,
          createdAt: r.createdAt.toISOString(),
          structure: o.structure,
        },
      ];
    });
  });

export const structureDecision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept") }).strict(),
  z.object({ action: z.literal("reject"), reason: z.string().trim().max(500).optional() }).strict(),
]);
export type StructureDecision = z.infer<typeof structureDecision>;

/**
 * Answers an AI model: accepted (the runner then publishes it) or turned down. Null when it is not an AI
 * model waiting for this account. Only one request can win, so a double tap answers once.
 */
export const decideStructure = (db: Db, accountId: string, id: string, d: StructureDecision) =>
  asAccount(db, accountId, async (tx): Promise<true | null> => {
    const row = await tx.proposal.findFirst({ where: { id, accountId, status: "PENDING" } });
    const ops = row ? asStructureOps(row.ops) : null;
    if (!row || !ops) return null;
    const decision =
      d.action === "accept"
        ? { accepted: true }
        : { accepted: false, ...(d.reason ? { reason: d.reason } : {}) };
    const { count } = await tx.proposal.updateMany({
      where: { id, accountId, status: "PENDING" },
      data: {
        status: d.action === "accept" ? "APPLIED" : "REJECTED",
        decidedAt: new Date(),
        ops: JSON.parse(JSON.stringify({ ...ops, decision })),
      },
    });
    return count === 1 ? true : null;
  });
