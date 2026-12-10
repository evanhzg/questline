// Ghost structures in game (5.15): what Questline Link asks for with the server's token. The library's
// builds with a 3D model (for /ql ghost's suggestions), one build's structure (the ghost itself), and the
// builds of a linked player's current walkthrough step. All of it is shared game data; only the step
// depends on the player's account.
import { asAccount, scoped, type Db } from "@questline/db";
import { z } from "zod";
import {
  materials,
  type Build,
  type Structure,
  type WalkthroughChapter,
} from "@questline/minecraft";
import { loadBuilds } from "@questline/minecraft/builds-store";
import { loadStructure, structureKeys } from "@questline/minecraft/structures-store";
import { nextStep } from "./mcquest";
import { listLinks, UUID } from "./mclink";

/** A build the mod may show as a ghost: one with a 3D model. */
export type GhostBuild = { key: string; title: string };

/** The library's builds with a 3D model, by title. */
export async function ghostBuilds(db: Db, packId: string): Promise<GhostBuild[]> {
  const [builds, models] = await Promise.all([loadBuilds(db, packId), structureKeys(db, packId)]);
  return builds
    .filter((b) => models.has(b.key))
    .map((b) => ({ key: b.key, title: b.title }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** What the mod needs to draw and build a ghost: the structure, and every block counted as its item. */
export type GhostStructure = {
  key: string;
  title: string;
  structure: Structure;
  materials: { item: string; count: number }[];
};

export async function ghostStructure(
  db: Db,
  packId: string,
  key: string,
): Promise<GhostStructure | null> {
  const [row, stored] = await Promise.all([
    db.packBuild.findUnique({ where: { packId_key: { packId, key } }, select: { content: true } }),
    loadStructure(db, packId, key),
  ]);
  if (!row || !stored) return null;
  const { credit: _credit, ...structure } = stored.structure;
  return {
    key,
    title: (row.content as unknown as Build).title,
    structure,
    materials: materials(structure),
  };
}

/**
 * The builds that pay off at a step of a chapter, else at the chapter's next steps that have some: for
 * `/ql ghost` alone. Pure.
 */
export function buildsNear(
  chapter: Pick<WalkthroughChapter, "steps">,
  stepId: string,
  builds: Pick<Build, "key" | "title" | "step">[],
  hasModel: (key: string) => boolean,
  ahead = 3,
): GhostBuild[] {
  const at = chapter.steps.findIndex((s) => s.id === stepId);
  if (at < 0) return [];
  for (const s of chapter.steps.slice(at, at + 1 + ahead)) {
    const here = builds.filter((b) => b.step === s.id && hasModel(b.key));
    if (here.length) return here.map((b) => ({ key: b.key, title: b.title }));
  }
  return [];
}

/** The builds for a linked player's current step, from their next quest on the route. */
export async function stepGhosts(
  db: Db,
  accountId: string,
  packId: string,
): Promise<{ step: string | null; builds: GhostBuild[] }> {
  const next = await nextStep(db, accountId);
  const quest = next?.step?.quest;
  const chapterId = next?.step?.chapter.id;
  if (!quest || !chapterId) return { step: null, builds: [] };
  const row = await db.packWalkthrough.findUnique({
    where: { packId_chapter: { packId, chapter: chapterId } },
    select: { content: true },
  });
  if (!row) return { step: null, builds: [] };
  const chapter = row.content as unknown as WalkthroughChapter;
  const step = chapter.steps.find((s) => s.quests.includes(quest));
  if (!step) return { step: null, builds: [] };
  const [builds, models] = await Promise.all([loadBuilds(db, packId), structureKeys(db, packId)]);
  return { step: step.title, builds: buildsNear(chapter, step.id, builds, (k) => models.has(k)) };
}

// --- From the website (5.16) ---------------------------------------------------------------------------

/** How long a ghost asked for on the website waits for its player to be online. */
export const GHOST_REQUEST_TTL_MS = 24 * 60 * 60_000;

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const ghostRequestInput = z.object({ build: z.string().regex(KEY).max(60) }).strict();
export const ghostDeliveryInput = z
  .object({ players: z.array(z.string().regex(UUID)).min(1).max(200) })
  .strict();

export type GhostAsk =
  { ok: true; players: string[] } | { ok: false; reason: "no model" | "no player" };

/**
 * "Ghost in game" on a build (5.16): the build's ghost waits for each of the account's linked players,
 * replacing one asked for before, until Questline Link places it where that player looks.
 */
export async function requestGhost(
  db: Db,
  accountId: string,
  packId: string,
  build: string,
  now = new Date(),
): Promise<GhostAsk> {
  if (!(await loadStructure(db, packId, build))) return { ok: false, reason: "no model" };
  const links = await listLinks(db, accountId);
  if (!links.length) return { ok: false, reason: "no player" };
  const players = [...new Map(links.map((l) => [l.playerUuid, l.playerName])).entries()];
  await asAccount(db, accountId, async (tx) => {
    for (const [playerUuid] of players)
      await tx.ghostRequest.upsert({
        where: { accountId_playerUuid: { accountId, playerUuid } },
        create: { accountId, playerUuid, packId, build, createdAt: now },
        update: { packId, build, createdAt: now },
      });
  });
  return { ok: true, players: players.map(([, name]) => name) };
}

/**
 * For a server's token: the ghosts waiting for its online players who are linked on it, taken (deleted)
 * as they are handed over. A request older than a day is dropped, not delivered.
 */
export async function takeGhostRequests(
  db: Db,
  deviceId: string,
  players: string[],
  now = new Date(),
): Promise<{ player: string; build: string }[]> {
  return scoped(db, { deviceId }, async (tx) => {
    const rows = await tx.ghostRequest.findMany({
      where: { playerUuid: { in: players } },
      select: { id: true, playerUuid: true, build: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    if (rows.length)
      await tx.ghostRequest.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    const fresh = rows.filter((r) => now.getTime() - r.createdAt.getTime() <= GHOST_REQUEST_TTL_MS);
    // One per player: the newest (a player linked to two accounts gets the last one asked).
    const byPlayer = new Map(fresh.map((r) => [r.playerUuid, r.build]));
    return [...byPlayer].map(([player, build]) => ({ player, build }));
  });
}
