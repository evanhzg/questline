// A player's All the Mons quest book: the pack loaded last (`quests:import`), its chapters, and the
// quests the player has marked done. A quest marked done is a Progress row in state "done" on the
// quest's node; marking it not done sets it back to "open". Progress is the account's own; the pack's
// nodes are shared game data the app only reads.
import { z } from "zod";
import { line, overlayQuest, packTexts } from "./atmons-text";
import { asAccount, type Db } from "@questline/db";
import {
  currentPack,
  GAME_KEY,
  questOf,
  ref,
  type ChapterContent,
  type ChapterGroup,
  type PackContent,
  type PackDiff,
  type QuestCriteria,
} from "@questline/minecraft";

export type AtmonsBook = {
  pack: { id: string; gameKey: string; version: string; diff?: PackDiff };
  groups: ChapterGroup[];
  chapters: ChapterContent[];
};

export type AtmonsQuest = { id: string; title: string } & QuestCriteria;

export type AtmonsChapter = {
  chapter: ChapterContent;
  /** In the chapter's order: each quest after what it depends on. */
  quests: AtmonsQuest[];
  /** Quests of other chapters this one depends on, by id: their name and chapter. */
  outside: Record<string, { title: string; chapter: string }>;
};

/** A tap: a quest of the current pack marked done or not. */
export const atmonsInput = z
  .object({ quest: z.string().regex(/^[0-9A-F]{16}$/), done: z.boolean() })
  .strict();
export type AtmonsInput = z.infer<typeof atmonsInput>;

/** The pack shown, or null when none is loaded on this server. */
export async function atmonsBook(
  db: Db,
  gameKey = GAME_KEY,
  lang = "en",
): Promise<AtmonsBook | null> {
  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  const content = pack.content as unknown as PackContent;
  const t = await packTexts(db, pack.id, lang);
  return {
    pack: {
      id: pack.id,
      gameKey: pack.gameKey,
      version: pack.version,
      ...(content.diff ? { diff: content.diff } : {}),
    },
    groups: content.groups.map((g) => ({
      ...g,
      title: line(t, `chapter_group.${g.id}.title`, g.title),
    })),
    chapters: content.chapters.map((c) => ({
      ...c,
      title: line(t, `chapter.${c.id}.title`, c.title),
      ...(c.subtitle ? { subtitle: line(t, `chapter.${c.id}.chapter_subtitle`, c.subtitle) } : {}),
    })),
  };
}

/** The ids of the quests the account has done in a pack. */
export const atmonsDone = (db: Db, accountId: string, packId: string, _gameKey = GAME_KEY) =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.progress.findMany({
      where: {
        accountId,
        state: "done",
        node: { packId },
      },
      select: { node: { select: { packRef: true } } },
    });
    return rows
      .flatMap((r) => {
        const id = questOf(r.node.packRef);
        return id ? [id] : [];
      })
      .sort();
  });

/** One chapter's quests, with the names of the quests elsewhere they wait on. */
export async function atmonsChapter(
  db: Db,
  book: AtmonsBook,
  chapterId: string,
  lang = "en",
): Promise<AtmonsChapter | null> {
  const t = await packTexts(db, book.pack.id, lang);
  const chapter = book.chapters.find((c) => c.id === chapterId);
  if (!chapter) return null;
  const qRef = (id: string) => ref.quest(id, book.pack.gameKey);
  const nodes = await db.node.findMany({
    where: { packId: book.pack.id, packRef: { in: chapter.quests.map(qRef) } },
    select: { packRef: true, title: true, criteria: true },
  });
  const byId = new Map(
    nodes.map((n) => {
      const id = questOf(n.packRef)!;
      return [id, { id, title: n.title, ...(n.criteria as unknown as QuestCriteria) }];
    }),
  );
  const quests = chapter.quests.flatMap((id) => byId.get(id) ?? []).map((q) => overlayQuest(q, t));
  const elsewhere = [...new Set(quests.flatMap((q) => q.dependencies).filter((d) => !byId.has(d)))];
  const outsideNodes = elsewhere.length
    ? await db.node.findMany({
        where: { packId: book.pack.id, packRef: { in: elsewhere.map(qRef) } },
        select: { packRef: true, title: true, criteria: true },
      })
    : [];
  const outside = Object.fromEntries(
    outsideNodes.map((n) => [
      questOf(n.packRef)!,
      {
        title: line(t, `quest.${questOf(n.packRef)}.title`, n.title),
        chapter: (n.criteria as unknown as QuestCriteria).chapter,
      },
    ]),
  );
  return { chapter, quests, outside };
}

/**
 * Marks a quest of the current pack done or not done. Returns the node id, or null when the pack has
 * no such quest. Marking a quest by hand does not check its dependencies: the game is the judge.
 */
export async function setAtmons(
  db: Db,
  accountId: string,
  input: AtmonsInput,
  gameKey = GAME_KEY,
): Promise<string | null> {
  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  const node = await db.node.findUnique({
    where: { packId_packRef: { packId: pack.id, packRef: ref.quest(input.quest, gameKey) } },
    select: { id: true },
  });
  if (!node) return null;
  const state = input.done ? "done" : "open";
  await asAccount(db, accountId, async (tx) => {
    await tx.progress.createMany({
      data: [{ accountId, nodeId: node.id, state, source: "manual" }],
      skipDuplicates: true,
    });
    await tx.progress.updateMany({
      where: { accountId, nodeId: node.id },
      data: { state, source: "manual" },
    });
  });
  return node.id;
}

/** Done and required (not optional) quests, for a chapter or the whole book. */
export function tally(chapters: ChapterContent[], done: Iterable<string>) {
  const have = new Set(done);
  let required = 0;
  let requiredDone = 0;
  let optionalDone = 0;
  for (const c of chapters) {
    const optional = new Set(c.optional);
    for (const q of c.quests) {
      if (optional.has(q)) {
        if (have.has(q)) optionalDone++;
        continue;
      }
      required++;
      if (have.has(q)) requiredDone++;
    }
  }
  return { required, done: requiredDone, optionalDone };
}
