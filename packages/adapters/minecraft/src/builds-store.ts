// The pack's items and the builds library in the database (5.8). `quests:import` writes the items read
// from the pack's files; the runner writes the builds the owner accepted. Both are shared game data,
// written with the owner connection only (the app role may read them).
import { Prisma, type Db } from "@questline/db";
import {
  enrichBuild,
  type Build,
  type BuildDraft,
  type BuildKind,
  type BuildOrigin,
  type ItemFacts,
} from "./builds";
import type { ItemIndex, ItemRecipe } from "./items";
import type { WalkthroughChapter } from "./walkthrough";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const CHUNK = 2000;

/** Replaces a pack's items with the ones read from its files. Returns how many were written. */
export async function importItems(db: Db, packId: string, index: ItemIndex): Promise<number> {
  const rows = [...index.items.values()].map((i) => ({
    packId,
    item: i.id,
    name: i.name ?? null,
    recipe: i.recipe ? json(i.recipe) : Prisma.DbNull,
    scripted: Boolean(i.scripted),
  }));
  await db.$transaction(
    async (tx) => {
      await tx.packItem.deleteMany({ where: { packId } });
      for (let i = 0; i < rows.length; i += CHUNK)
        await tx.packItem.createMany({ data: rows.slice(i, i + CHUNK) });
    },
    { timeout: 300_000 },
  );
  return rows.length;
}

/** How many items a pack has from its files: 0 when its mods were not read. */
export const itemCount = (db: Pick<Db, "packItem">, packId: string) =>
  db.packItem.count({ where: { packId } });

/** What the pack's files say about some items: name, recipe, scripted. Unknown ids are left out. */
export async function itemFacts(
  db: Pick<Db, "packItem">,
  packId: string,
  ids: Iterable<string>,
): Promise<Map<string, ItemFacts>> {
  const want = [...new Set(ids)];
  const out = new Map<string, ItemFacts>();
  for (let i = 0; i < want.length; i += CHUNK) {
    const rows = await db.packItem.findMany({
      where: { packId, item: { in: want.slice(i, i + CHUNK) } },
      select: { item: true, name: true, recipe: true, scripted: true },
    });
    for (const r of rows)
      out.set(r.item, {
        ...(r.name ? { name: r.name } : {}),
        ...(r.recipe ? { recipe: r.recipe as unknown as ItemRecipe } : {}),
        ...(r.scripted ? { scripted: true } : {}),
      });
  }
  return out;
}

/** Item names for a list of ids, from the pack's files; ids with no name are left out. */
export async function itemNames(db: Pick<Db, "packItem">, packId: string, ids: Iterable<string>) {
  const facts = await itemFacts(db, packId, ids);
  return new Map([...facts].flatMap(([id, f]) => (f.name ? [[id, f.name] as const] : [])));
}

export type LibraryBuild = Build & { position: number };

/** A pack's builds library, in walkthrough order (by chapter, then by step), then by title. */
export async function loadBuilds(
  db: Pick<Db, "packBuild" | "packWalkthrough">,
  packId: string,
): Promise<LibraryBuild[]> {
  const [rows, chapters] = await Promise.all([
    db.packBuild.findMany({ where: { packId }, select: { content: true, chapter: true } }),
    db.packWalkthrough.findMany({ where: { packId }, select: { chapter: true, position: true } }),
  ]);
  const at = new Map(chapters.map((c) => [c.chapter, c.position]));
  return rows
    .map((r) => ({ ...(r.content as unknown as Build), position: at.get(r.chapter) ?? 1e6 }))
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
}

/** The keys and titles in a pack's library, for the AI to see what is there already. */
export async function libraryIndex(db: Pick<Db, "packBuild">, packId: string) {
  const rows = await db.packBuild.findMany({
    where: { packId },
    select: { key: true, kind: true, content: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    key: r.key,
    kind: r.kind as BuildKind,
    title: (r.content as unknown as Build).title,
  }));
}

/**
 * Adds accepted drafts to the library, with names and costs from the pack's items. A draft whose step
 * is no longer in the walkthrough (the pack changed since) is left out. Returns the keys written and
 * the ones left out.
 */
export async function publishBuilds(
  db: Db,
  packId: string,
  drafts: BuildDraft[],
  proposalId: string | null,
  accepted: Date,
  origin: BuildOrigin = "ai",
): Promise<{ written: string[]; skipped: string[] }> {
  const chapters = await db.packWalkthrough.findMany({
    where: { packId, chapter: { in: [...new Set(drafts.map((d) => d.chapter))] } },
    select: { chapter: true, content: true },
  });
  const steps = new Map(
    chapters.map((c) => [
      c.chapter,
      new Set((c.content as unknown as WalkthroughChapter).steps.map((s) => s.id)),
    ]),
  );
  const ingredientIds = new Set<string>();
  const ids = drafts.flatMap((d) => [...d.machines, ...d.materials].map((m) => m.item));
  let facts = await itemFacts(db, packId, ids);
  for (const f of facts.values())
    for (const i of f.recipe?.ingredients ?? []) if (i.item) ingredientIds.add(i.item);
  // The ingredients' names too, for the cost list.
  const more = await itemFacts(
    db,
    packId,
    [...ingredientIds].filter((i) => !facts.has(i)),
  );
  facts = new Map([...facts, ...more]);
  const written: string[] = [];
  const skipped: string[] = [];
  for (const d of drafts) {
    if (!steps.get(d.chapter)?.has(d.step)) {
      skipped.push(d.key);
      continue;
    }
    const build = enrichBuild(d, (id) => facts.get(id), accepted, origin);
    const data = {
      kind: d.kind,
      chapter: d.chapter,
      step: d.step,
      content: json(build),
      proposalId,
    };
    await db.packBuild.upsert({
      where: { packId_key: { packId, key: d.key } },
      create: { packId, key: d.key, ...data },
      update: data,
    });
    written.push(d.key);
  }
  return { written, skipped };
}

/**
 * After a pack update: copies the previous version's builds whose step is still in the walkthrough,
 * with their costs worked out again from the new pack's items. Safe to run again.
 */
export async function carryBuilds(
  db: Db,
  packId: string,
): Promise<{ carried: number; dropped: string[] }> {
  const pack = await db.knowledgePack.findUniqueOrThrow({
    where: { id: packId },
    select: { gameKey: true },
  });
  const previous = await db.knowledgePack.findFirst({
    where: { gameKey: pack.gameKey, id: { not: packId } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!previous) return { carried: 0, dropped: [] };
  const old = await db.packBuild.findMany({
    where: { packId: previous.id },
    select: { content: true, proposalId: true, createdAt: true },
  });
  if (!old.length) return { carried: 0, dropped: [] };
  const have = new Set(
    (await db.packBuild.findMany({ where: { packId }, select: { key: true } })).map((r) => r.key),
  );
  let carried = 0;
  const dropped: string[] = [];
  for (const r of old) {
    const b = r.content as unknown as Build;
    if (have.has(b.key)) continue;
    const res = await publishBuilds(
      db,
      packId,
      [asDraft(b)],
      r.proposalId,
      b.accepted ? new Date(b.accepted) : r.createdAt,
      b.source ?? "ai",
    );
    carried += res.written.length;
    dropped.push(...res.skipped);
  }
  return { carried, dropped };
}

/** A library build back as the draft it was accepted from. */
function asDraft(b: Build): BuildDraft {
  return {
    key: b.key,
    title: b.title,
    kind: b.kind,
    summary: b.summary,
    chapter: b.chapter,
    step: b.step,
    machines: b.machines.map((m) => ({ item: m.item, count: m.count })),
    materials: b.materials.map((m) => ({ item: m.item, count: m.count })),
    steps: b.steps,
  };
}

/**
 * Works out every build's names and costs again from the pack's items, after its recipes changed (the
 * server's export, 5.9). A build whose step is gone stays as it was. Returns how many were written.
 */
export async function refreshBuilds(db: Db, packId: string): Promise<number> {
  const rows = await db.packBuild.findMany({
    where: { packId },
    select: { content: true, proposalId: true, createdAt: true },
  });
  let written = 0;
  for (const r of rows) {
    const b = r.content as unknown as Build;
    const res = await publishBuilds(
      db,
      packId,
      [asDraft(b)],
      r.proposalId,
      b.accepted ? new Date(b.accepted) : r.createdAt,
      b.source ?? "ai",
    );
    written += res.written.length;
  }
  return written;
}
