// A linked player's situation (5.9), as Questline Link reports it, and the server's recipe export. The
// server copy of the mod sends each kind the server and the player share: inventory, dimension and chunk,
// Pokédex, recipe book. Each lands on the account the player linked on that server, and nowhere else; a
// kind turned off is cleared. The recipe export lands on the server token's own account, in parts; the
// runner turns a complete one from the owner's server into the shared recipe graph.
import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { EXPORT_LIMITS, MC_ID } from "@questline/minecraft";
import { linkedAccount, UUID } from "./mclink";

export const KINDS = ["inventory", "dimension", "pokedex", "recipes"] as const;
export type Kind = (typeof KINDS)[number];

export const SITUATION_LIMITS = { items: 5_000, species: 5_000, recipes: 200_000 };

const id = z.string().max(200).regex(MC_ID);
const uuid = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.string().regex(UUID));

export const situationInput = z
  .object({
    player: uuid,
    name: z.string().min(1).max(32),
    inventory: z
      .array(z.object({ item: id, count: z.number().int().min(1).max(10_000_000) }).strict())
      .max(SITUATION_LIMITS.items)
      .optional(),
    dimension: z
      .object({
        id,
        chunkX: z.number().int().min(-2_000_000).max(2_000_000),
        chunkZ: z.number().int().min(-2_000_000).max(2_000_000),
      })
      .strict()
      .optional(),
    pokedex: z
      .array(z.object({ species: id, state: z.enum(["seen", "caught"]) }).strict())
      .max(SITUATION_LIMITS.species)
      .optional(),
    recipes: z.array(id).max(SITUATION_LIMITS.recipes).optional(),
    /** Kinds the server or the player turned off: what Questline holds of them is cleared. */
    off: z.array(z.enum(KINDS)).max(KINDS.length).optional(),
  })
  .strict();
export type SituationInput = z.infer<typeof situationInput>;

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** What the report changes on the row: each kind given is replaced; each kind off is cleared. */
export function situationData(input: SituationInput, now: Date) {
  const data: Record<string, unknown> = { playerName: input.name };
  if (input.inventory) {
    const merged = new Map<string, number>();
    for (const s of input.inventory) merged.set(s.item, (merged.get(s.item) ?? 0) + s.count);
    data.inventory = json(Object.fromEntries(merged));
    data.inventoryAt = now;
  }
  if (input.dimension) {
    data.dimension = input.dimension.id;
    data.chunkX = input.dimension.chunkX;
    data.chunkZ = input.dimension.chunkZ;
    data.dimensionAt = now;
  }
  if (input.pokedex) {
    data.pokedex = json(Object.fromEntries(input.pokedex.map((p) => [p.species, p.state])));
    data.pokedexAt = now;
  }
  if (input.recipes) {
    data.recipes = json([...new Set(input.recipes)].sort());
    data.recipesAt = now;
  }
  for (const k of input.off ?? []) {
    if (k === "dimension")
      Object.assign(data, { dimension: null, chunkX: null, chunkZ: null, dimensionAt: null });
    else Object.assign(data, { [k]: null, [`${k}At`]: null });
  }
  return data;
}

/**
 * Keeps a report on the account the player linked on this server. Null when the player is not linked
 * there: nothing is kept for them.
 */
export async function recordSituation(
  db: Db,
  device: { id: string },
  input: SituationInput,
  now = new Date(),
): Promise<{ accountId: string } | null> {
  const accountId = await linkedAccount(db, device.id, input.player);
  if (!accountId) return null;
  const data = situationData(input, now) as Prisma.MinecraftSituationUncheckedUpdateInput;
  await asAccount(db, accountId, (tx) =>
    tx.minecraftSituation.upsert({
      where: { accountId_playerUuid: { accountId, playerUuid: input.player } },
      create: {
        ...(data as Prisma.MinecraftSituationUncheckedCreateInput),
        accountId,
        playerUuid: input.player,
        playerName: input.name,
      },
      update: data,
    }),
  );
  return { accountId };
}

// --- What the page shows -------------------------------------------------------------------------

export type SituationView = {
  player: string;
  name: string;
  updatedAt: string;
  /** Null when not shared. */
  place: { dimension: string; chunkX: number; chunkZ: number; at: string } | null;
  inventory: {
    distinct: number;
    total: number;
    top: { item: string; name: string; count: number }[];
    at: string;
  } | null;
  pokedex: { seen: number; caught: number; at: string } | null;
  recipes: { count: number; at: string } | null;
  /** Advancements earned per mod (Questline Link sends them since 5.3): the tech milestones. */
  milestones: { mod: string; count: number }[];
};

/** "minecraft:the_nether" reads "The Nether"; a mod's dimension keeps its mod: "Aether (aether)". */
export function dimensionName(id: string): string {
  const [ns, path = ""] = id.split(":");
  const words = path
    .split(/[_/]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
  return ns === "minecraft" ? words : `${words} (${ns})`;
}

/** Advancements per mod, most first. */
export function milestonesOf(ids: string[]): { mod: string; count: number }[] {
  const by = new Map<string, number>();
  for (const i of ids) {
    const mod = i.split(":")[0]!;
    by.set(mod, (by.get(mod) ?? 0) + 1);
  }
  return [...by]
    .map(([mod, count]) => ({ mod, count }))
    .sort((a, b) => b.count - a.count || a.mod.localeCompare(b.mod));
}

const iso = (d: Date | null) => d?.toISOString() ?? "";

/** This account's linked players as last reported, with item names from the pack when it has them. */
export async function situationViews(
  db: Db,
  accountId: string,
  names: (ids: string[]) => Promise<Map<string, string>> = async () => new Map(),
  top = 12,
): Promise<SituationView[]> {
  const [rows, events] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.minecraftSituation.findMany({ where: { accountId }, orderBy: { updatedAt: "desc" } }),
      tx.event.findMany({
        where: { accountId, type: "mc.advancement" },
        select: { payload: true },
      }),
    ]),
  );
  const byPlayer = new Map<string, string[]>();
  for (const e of events) {
    const p = e.payload as { id?: string; player?: string };
    if (!p.id || !p.player) continue;
    byPlayer.set(p.player, [...(byPlayer.get(p.player) ?? []), p.id]);
  }
  const out: SituationView[] = [];
  for (const r of rows) {
    const inv = (r.inventory ?? null) as Record<string, number> | null;
    const sorted = inv
      ? Object.entries(inv).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      : [];
    const named = await names(sorted.slice(0, top).map(([i]) => i));
    const dex = (r.pokedex ?? null) as Record<string, string> | null;
    const recipes = (r.recipes ?? null) as string[] | null;
    out.push({
      player: r.playerUuid,
      name: r.playerName,
      updatedAt: r.updatedAt.toISOString(),
      place:
        r.dimension && r.chunkX !== null && r.chunkZ !== null
          ? { dimension: r.dimension, chunkX: r.chunkX, chunkZ: r.chunkZ, at: iso(r.dimensionAt) }
          : null,
      inventory: inv
        ? {
            distinct: sorted.length,
            total: sorted.reduce((n, [, c]) => n + c, 0),
            top: sorted.slice(0, top).map(([item, count]) => ({
              item,
              name: named.get(item) ?? item,
              count,
            })),
            at: iso(r.inventoryAt),
          }
        : null,
      pokedex: dex
        ? {
            seen: Object.keys(dex).length,
            caught: Object.values(dex).filter((s) => s === "caught").length,
            at: iso(r.pokedexAt),
          }
        : null,
      recipes: recipes ? { count: recipes.length, at: iso(r.recipesAt) } : null,
      milestones: milestonesOf(byPlayer.get(r.playerUuid) ?? []),
    });
  }
  return out;
}

// --- The recipe export -----------------------------------------------------------------------------

const L = EXPORT_LIMITS;

export const exportPartInput = z
  .object({
    exportId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    fingerprint: z.string().regex(/^[0-9a-f]{16,128}$/),
    packVersion: z.string().max(40).optional(),
    part: z.number().int().min(0),
    parts: z.number().int().min(1).max(L.parts),
    recipes: z
      .array(
        z
          .object({
            id,
            type: id,
            output: id,
            count: z.number().int().min(1).max(1_000_000),
            ingredients: z
              .array(
                z
                  .object({
                    items: z.array(id).min(1).max(L.itemsPerIngredient),
                    tag: id.optional(),
                    count: z.number().int().min(1).max(1_000_000),
                  })
                  .strict(),
              )
              .max(L.ingredients),
          })
          .strict(),
      )
      .max(L.recipesPerPart),
    tags: z
      .array(z.object({ tag: id, items: z.array(id).max(L.itemsPerTag) }).strict())
      .max(L.tagsPerPart),
  })
  .strict()
  .refine((p) => p.part < p.parts, { message: "part must be below parts" });
export type ExportPartInput = z.infer<typeof exportPartInput>;

/**
 * Only the owner's server feeds the pack's shared recipe graph (the runner works for the owner): a
 * friend's server is refused rather than its parts kept for nothing.
 */
export async function mayExport(db: Db, accountId: string): Promise<boolean> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUnique({ where: { id: accountId }, select: { isOwner: true } }),
  );
  return a?.isOwner === true;
}

/** How long an export may take to arrive in full before its parts are cleared. */
export const EXPORT_TTL_MS = 2 * 86_400_000;

/**
 * Keeps one part of an export on the token's account (a part sent again replaces itself). The first
 * part clears exports of this account that never completed and are past their time. Returns how many
 * parts of this export have arrived.
 */
export async function recordExportPart(
  db: Db,
  device: { accountId: string },
  p: ExportPartInput,
  now = new Date(),
) {
  const { accountId } = device;
  return asAccount(db, accountId, async (tx) => {
    if (p.part === 0)
      await tx.recipeExport.deleteMany({
        where: {
          accountId,
          exportId: { not: p.exportId },
          appliedAt: null,
          createdAt: { lt: new Date(now.getTime() - EXPORT_TTL_MS) },
        },
      });
    const data = json({ recipes: p.recipes, tags: p.tags });
    await tx.recipeExport.upsert({
      where: { accountId_exportId_part: { accountId, exportId: p.exportId, part: p.part } },
      create: {
        accountId,
        exportId: p.exportId,
        fingerprint: p.fingerprint,
        packVersion: p.packVersion ?? null,
        part: p.part,
        parts: p.parts,
        data,
      },
      update: { data, fingerprint: p.fingerprint, parts: p.parts },
    });
    const received = await tx.recipeExport.count({ where: { accountId, exportId: p.exportId } });
    return { received, parts: p.parts, complete: received >= p.parts };
  });
}
