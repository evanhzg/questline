// The recipe graph (5.9), driven by the runner: Questline Link's export arrives in parts on the server
// token's account (the owner's, since the runner works only for the owner). Once every part of an
// export is in, the runner writes it as the pack's shared recipe graph, gives each item the recipe the
// builds library shows, and works the library's costs out again. No AI: it runs on every look.
//
// Two connections, as for the builds: `db` (the app role) reads the parts; `packDb` owns the shared tables.
import { asAccount, type Db } from "@questline/db";
import { currentPack, GAME_KEY, joinExport, type ExportPart } from "@questline/minecraft";
import { applyRecipeExport, type ApplyResult } from "@questline/minecraft/recipes-store";

/** An export that failed to apply is tried again after this long, not on every look. */
const RETRY_MS = 30 * 60_000;
const failed = new Map<string, number>();

/** The newest export whose parts have all arrived and that is not applied yet, or null. */
export async function completeExport(db: Db, accountId: string) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.recipeExport.findMany({
      where: { accountId, appliedAt: null },
      select: { exportId: true, part: true, parts: true, createdAt: true },
    }),
  );
  const by = new Map<string, { parts: number; have: Set<number>; at: number }>();
  for (const r of rows) {
    const e = by.get(r.exportId) ?? { parts: r.parts, have: new Set<number>(), at: 0 };
    e.have.add(r.part);
    e.at = Math.max(e.at, r.createdAt.getTime());
    by.set(r.exportId, e);
  }
  const done = [...by]
    .filter(([, e]) => [...Array(e.parts).keys()].every((i) => e.have.has(i)))
    .sort((a, b) => b[1].at - a[1].at);
  return done[0]?.[0] ?? null;
}

/**
 * Applies the newest complete export to the pack it names (or the current one), then clears its parts'
 * data and every older export of the account. Returns what was written, or null when nothing was due.
 */
export async function applyExports(
  db: Db,
  packDb: Db,
  accountId: string,
  log: (msg: string) => void = () => {},
  gameKey = GAME_KEY,
): Promise<ApplyResult | null> {
  const exportId = await completeExport(db, accountId);
  if (!exportId) return null;
  const failedAt = failed.get(exportId);
  if (failedAt !== undefined && Date.now() - failedAt < RETRY_MS) return null;
  const rows = await asAccount(db, accountId, (tx) =>
    tx.recipeExport.findMany({ where: { accountId, exportId }, orderBy: { part: "asc" } }),
  );
  const joined = joinExport(
    rows.map((r) => ({
      exportId,
      fingerprint: r.fingerprint,
      ...(r.packVersion ? { packVersion: r.packVersion } : {}),
      part: r.part,
      parts: r.parts,
      ...(r.data as Pick<ExportPart, "recipes" | "tags">),
    })),
  );
  if (!joined) return null;
  const named = joined.packVersion
    ? await packDb.knowledgePack.findUnique({
        where: { gameKey_version: { gameKey, version: joined.packVersion } },
        select: { id: true },
      })
    : null;
  const pack = named ?? (await currentPack(db, gameKey));
  if (!pack) {
    log("recipe export: no quest book loaded, so it waits");
    return null;
  }
  let r: ApplyResult;
  try {
    r = await applyRecipeExport(packDb, pack.id, joined);
    failed.delete(exportId);
  } catch (err) {
    failed.set(exportId, Date.now());
    throw err;
  }
  const first = rows.reduce((t, x) => Math.min(t, x.createdAt.getTime()), Infinity);
  await asAccount(db, accountId, async (tx) => {
    await tx.recipeExport.updateMany({
      where: { accountId, exportId },
      data: { appliedAt: new Date(), data: {} },
    });
    // Older exports, applied or never completed, are replaced by this one.
    await tx.recipeExport.deleteMany({
      where: { accountId, exportId: { not: exportId }, createdAt: { lt: new Date(first) } },
    });
  });
  log(
    `recipe export ${joined.fingerprint.slice(0, 12)}: ${r.recipes} recipes, ${r.tags} tags; ` +
      `${r.items} items shown with the server's recipe, ${r.dropped} recipes the server does not load dropped, ` +
      `${r.builds} builds' costs worked out again`,
  );
  return r;
}
