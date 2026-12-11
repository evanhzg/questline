// Writes a quest book into KnowledgePack, Node and Edge as `atmons-quests@<pack version>`. Run again
// with the same version, it updates in place and changes nothing that did not change. Run with a newer
// version, it makes a new pack beside the old one, then carries every account's progress over by quest
// id, moves the TODO tasks that point at a quest to its new node, and flags the tasks whose quest is
// gone with a comment (the old pack and its nodes stay, so nothing is lost).
import type { Db } from "@questline/db";
import type { QuestBook } from "./book";
import {
  buildGraph,
  diffQuests,
  GAME_KEY,
  GAME_NAME,
  PACK_CONFIDENCE,
  PACK_NAME,
  packContent,
  questOf,
  questSignature,
  type PackDiff,
  type QuestCriteria,
} from "./graph";

export type ImportResult = {
  packId: string;
  version: string;
  /** False when this version was already loaded and has been updated in place. */
  created: boolean;
  nodes: number;
  edges: number;
  /** Nodes written or rewritten: zero on a second run with the same files. */
  written: number;
  /** Nodes of this version that the files no longer have, kept for the progress on them. */
  stale: number;
  diff?: PackDiff;
  carried?: {
    /** Progress rows copied to the new version. */
    progress: number;
    /** Progress rows on quests the new version does not have, left on the old version. */
    orphanedProgress: number;
    /** TODO tasks moved to the new version's node. */
    tasksMoved: number;
    /** TODO tasks whose quest is gone, flagged with a comment. */
    tasksFlagged: number;
  };
};

/** JSON with its keys sorted: Postgres keeps jsonb keys in its own order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
const sameJson = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const VERSION = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,39}$/;

/** The pack version a player sees, such as "1.4.2": letters, digits, dots and dashes. */
export function checkVersion(version: string): string {
  const v = version.trim();
  if (!VERSION.test(v)) throw new Error(`"${version}" is not a pack version such as 1.4.2.`);
  return v;
}

/** The game a book belongs to: All the Mons unless told otherwise (tests use their own). */
export type BookGame = { key: string; name: string; packName?: string };
export const ATMONS: BookGame = { key: GAME_KEY, name: GAME_NAME, packName: PACK_NAME };

export async function importQuestBook(
  db: Db,
  book: QuestBook,
  packVersion: string,
  game: BookGame = ATMONS,
): Promise<ImportResult> {
  const version = checkVersion(packVersion);
  const gameKey = game.key;
  const packName = game.packName ?? `${gameKey}-quests`;
  const graph = buildGraph(book, gameKey);
  return db.$transaction(
    async (tx) => {
      // Two imports at once would both make the game and the pack: they take turns.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${gameKey}-pack`}))`;
      await tx.game.upsert({
        where: { key: gameKey },
        create: { key: gameKey, name: game.name },
        update: {},
      });
      const existing = await tx.knowledgePack.findUnique({
        where: { gameKey_version: { gameKey, version } },
        select: { id: true, createdAt: true },
      });
      // The version progress comes from: the newest one loaded before this one.
      const previous = await tx.knowledgePack.findFirst({
        where: {
          gameKey,
          version: { not: version },
          ...(existing ? { createdAt: { lt: existing.createdAt } } : {}),
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, version: true },
      });

      const signatures = new Map(
        graph.nodes.map((n) => [questOf(n.ref)!, questSignature(n.title, n.criteria)]),
      );
      let diff: PackDiff | undefined;
      const oldNodes = previous
        ? await tx.node.findMany({
            where: { packId: previous.id },
            select: { id: true, packRef: true, title: true, criteria: true },
          })
        : [];
      if (previous) {
        const before = new Map(
          oldNodes.flatMap((n) => {
            const q = questOf(n.packRef);
            const c = n.criteria as unknown as QuestCriteria;
            return q && c?.tasks ? [[q, questSignature(n.title, c)] as const] : [];
          }),
        );
        diff = diffQuests(before, signatures, previous.version);
      }

      const content = JSON.parse(JSON.stringify(packContent(book, version, diff, packName)));
      const sources = [
        {
          what:
            gameKey === "vanilla"
              ? `Built-in Minecraft Vanilla advancements, version ${version}`
              : `The pack's quest book, config/ftbquests/quests (FTB Quests), version ${version}`,
          read: new Date().toISOString().slice(0, 10),
        },
      ];
      const pack = await tx.knowledgePack.upsert({
        where: { gameKey_version: { gameKey, version } },
        create: { gameKey, version, content, sources, confidence: PACK_CONFIDENCE },
        update: { content, sources, confidence: PACK_CONFIDENCE },
        select: { id: true },
      });

      // Nodes: new ones in one statement, and only the changed ones rewritten.
      const have = new Map(
        (
          await tx.node.findMany({
            where: { packId: pack.id },
            select: { id: true, packRef: true, title: true, criteria: true },
          })
        ).map((n) => [n.packRef, n]),
      );
      let written = 0;
      const fresh = graph.nodes.filter((n) => !have.has(n.ref));
      if (fresh.length) {
        await tx.node.createMany({
          data: fresh.map((n) => ({
            packId: pack.id,
            packRef: n.ref,
            title: n.title,
            criteria: JSON.parse(JSON.stringify(n.criteria)),
          })),
        });
        written += fresh.length;
      }
      for (const n of graph.nodes) {
        const row = have.get(n.ref);
        if (!row) continue;
        const criteria = JSON.parse(JSON.stringify(n.criteria));
        if (row.title === n.title && sameJson(row.criteria, criteria)) continue;
        await tx.node.update({ where: { id: row.id }, data: { title: n.title, criteria } });
        written++;
      }
      const ids = new Map(
        (
          await tx.node.findMany({
            where: { packId: pack.id },
            select: { id: true, packRef: true },
          })
        ).map((n) => [n.packRef, n.id]),
      );

      await tx.edge.deleteMany({ where: { from: { packId: pack.id } } });
      await tx.edge.createMany({
        data: graph.edges.map((e) => ({
          fromId: ids.get(e.from)!,
          toId: ids.get(e.to)!,
          kind: e.kind,
          n: e.n ?? null,
          m: e.m ?? null,
        })),
      });

      const inBook = new Set(graph.nodes.map((n) => n.ref));
      const stale = [...ids.keys()].filter((r) => !inBook.has(r)).length;
      const result: ImportResult = {
        packId: pack.id,
        version,
        created: !existing,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        written,
        stale,
        ...(diff ? { diff } : {}),
      };
      // Progress moves once, when the version first arrives.
      if (existing || !previous) return result;

      const oldById = new Map(oldNodes.map((n) => [n.id, n]));
      const rows = await tx.progress.findMany({
        where: { nodeId: { in: oldNodes.map((n) => n.id) } },
        select: {
          accountId: true,
          nodeId: true,
          state: true,
          counter: true,
          target: true,
          counts: true,
          source: true,
        },
      });
      const carry = rows.flatMap((p) => {
        const to = ids.get(oldById.get(p.nodeId)!.packRef);
        if (!to || !inBook.has(oldById.get(p.nodeId)!.packRef)) return [];
        return [{ ...p, nodeId: to, counts: p.counts ?? {} }];
      });
      if (carry.length) {
        await tx.progress.createMany({
          data: carry.map((p) => ({ ...p, counts: JSON.parse(JSON.stringify(p.counts)) })),
          skipDuplicates: true,
        });
      }

      let tasksMoved = 0;
      let tasksFlagged = 0;
      const tasks = await tx.task.findMany({
        where: { nodeId: { in: oldNodes.map((n) => n.id) } },
        select: { id: true, accountId: true, nodeId: true },
      });
      for (const t of tasks) {
        const old = oldById.get(t.nodeId!)!;
        const to = inBook.has(old.packRef) ? ids.get(old.packRef) : undefined;
        if (to) {
          await tx.task.update({ where: { id: t.id }, data: { nodeId: to } });
          tasksMoved++;
        } else {
          await tx.comment.create({
            data: {
              accountId: t.accountId,
              taskId: t.id,
              author: "SYSTEM",
              body:
                `The quest this task follows, "${old.title}" (${questOf(old.packRef) ?? old.packRef}), ` +
                `is not in ${packName}@${version}. The task still points at it in ${previous.version}.`,
            },
          });
          tasksFlagged++;
        }
      }
      result.carried = {
        progress: carry.length,
        orphanedProgress: rows.length - carry.length,
        tasksMoved,
        tasksFlagged,
      };
      return result;
    },
    { timeout: 300_000, maxWait: 30_000 },
  );
}

/** The pack the site shows: the version loaded last. */
export const currentPack = (db: Pick<Db, "knowledgePack">, gameKey = GAME_KEY) =>
  db.knowledgePack.findFirst({
    where: { gameKey },
    orderBy: { createdAt: "desc" },
    select: { id: true, gameKey: true, version: true, content: true },
  });
