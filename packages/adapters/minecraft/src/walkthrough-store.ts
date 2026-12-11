// The default walkthrough in the database (5.6): a PackWalkthrough row per chapter of a pack. The import
// writes what the rules built; the runner's `walkthrough` job adds the AI's notes after `checkNotes`.
// Shared game data, written with the owner connection only (the app role may read it).
import { Prisma, type Db } from "@questline/db";
import { questPrefix, ref, type PackContent, type QuestCriteria } from "./graph";
import { loadTexts, syncWalkthroughTexts, type WalkthroughTextSync } from "./texts";
import {
  addNotes,
  assemble,
  bookFromPack,
  buildWalkthrough,
  checkNotes,
  collectWalkthroughTexts,
  currentNotes,
  nextNotesBatch,
  overlayBookTexts,
  overlayWalkthroughTexts,
  stepChatTip,
  withNotes,
  type ChapterNotes,
  type Walkthrough,
  type WalkthroughChapter,
} from "./walkthrough";

/** Runs whose notes were all turned down before a chapter is left as the rules wrote it. */
export const NOTES_MAX_TRIES = 3;

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const asNotes = (v: unknown): ChapterNotes | null =>
  v && typeof v === "object" && "steps" in v ? (v as ChapterNotes) : null;

export type WalkthroughImport = {
  chapters: number;
  steps: number;
  /** Steps whose AI notes still apply, from this pack or the version before. */
  notesKept: number;
  /** Chapters the book no longer has, removed. */
  removed: number;
};

/**
 * Writes a pack's walkthrough. Notes already written for a step stay while the step is unchanged: from
 * this pack's rows, or else from the same chapter in the game's previous pack. Safe to run again.
 */
export async function importWalkthrough(
  db: Db,
  packId: string,
  w: Walkthrough,
): Promise<WalkthroughImport> {
  const result = await db.$transaction(
    async (tx) => {
      const pack = await tx.knowledgePack.findUniqueOrThrow({
        where: { id: packId },
        select: { gameKey: true },
      });
      const previous = await tx.knowledgePack.findFirst({
        where: { gameKey: pack.gameKey, id: { not: packId } },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      const rows = await tx.packWalkthrough.findMany({
        where: { packId: { in: previous ? [packId, previous.id] : [packId] } },
        select: { packId: true, chapter: true, notes: true },
      });
      const mine = new Map(rows.filter((r) => r.packId === packId).map((r) => [r.chapter, r]));
      const before = new Map(rows.filter((r) => r.packId !== packId).map((r) => [r.chapter, r]));

      let notesKept = 0;
      const synced: { chapter: string; content: WalkthroughChapter; notes: ChapterNotes | null }[] =
        [];
      for (const c of w.chapters) {
        const old = asNotes(mine.get(c.id)?.notes) ?? asNotes(before.get(c.id)?.notes);
        const notes = old ? currentNotes(c, old) : null;
        const kept = notes ? Object.keys(notes.steps).length : 0;
        notesKept += kept;
        synced.push({ chapter: c.id, content: c, notes });
        const data = {
          position: c.position,
          content: json(c),
          notes: notes && (kept || notes.intro) ? json(notes) : Prisma.DbNull,
        };
        await tx.packWalkthrough.upsert({
          where: { packId_chapter: { packId, chapter: c.id } },
          create: { packId, chapter: c.id, ...data },
          update: { ...data, tries: 0 },
        });
      }
      const gone = [...mine.keys()].filter((id) => !w.chapters.some((c) => c.id === id));
      if (gone.length)
        await tx.packWalkthrough.deleteMany({ where: { packId, chapter: { in: gone } } });
      return {
        report: {
          chapters: w.chapters.length,
          steps: w.counts.steps,
          notesKept,
          removed: gone.length,
        },
        synced,
      };
    },
    { timeout: 120_000 },
  );
  await syncWalkthroughTexts(db, packId, collectWalkthroughTexts(result.synced));
  return result.report;
}

/** Syncs the pack's walkthrough AI notes into PackText so the translate job picks them up (5.13). */
export async function syncPackWalkthroughTexts(
  db: Db,
  packId: string,
): Promise<WalkthroughTextSync> {
  const rows = await db.packWalkthrough.findMany({
    where: { packId },
    select: { chapter: true, content: true, notes: true },
  });
  return syncWalkthroughTexts(
    db,
    packId,
    collectWalkthroughTexts(
      rows.map((r) => ({
        chapter: r.chapter,
        content: r.content as unknown as WalkthroughChapter,
        notes: asNotes(r.notes),
      })),
    ),
  );
}

/**
 * A pack's walkthrough, chapters in order, with the AI's notes that still apply. Null before the import.
 * For `lang` other than `"en"`, rules-generated lines render in `lang` (French) with PackText overlaid
 * on book and AI-note text, falling back to English where not translated yet (5.13).
 */
export async function loadWalkthrough(
  db: Pick<Db, "packWalkthrough" | "knowledgePack" | "node" | "packText">,
  packId: string,
  lang = "en",
  opts: { texts?: ReadonlyMap<string, string> } = {},
): Promise<Walkthrough | null> {
  const [pack, rows] = await Promise.all([
    db.knowledgePack.findUnique({
      where: { id: packId },
      select: { gameKey: true, version: true, content: true },
    }),
    db.packWalkthrough.findMany({
      where: { packId },
      orderBy: { position: "asc" },
      select: { chapter: true, content: true, notes: true },
    }),
  ]);
  if (!pack || !rows.length) return null;
  if (lang === "en") {
    return assemble(
      rows.map((r) => withNotes(r.content as unknown as WalkthroughChapter, asNotes(r.notes))),
      pack.version,
    );
  }
  const [texts, nodes] = await Promise.all([
    opts.texts ? Promise.resolve(opts.texts) : loadTexts(db as Db, packId, lang),
    db.node.findMany({
      where: { packId, packRef: { startsWith: questPrefix(pack.gameKey) } },
      select: { packRef: true, title: true, criteria: true },
    }),
  ]);
  const packContent = pack.content as unknown as PackContent | null;
  if (nodes.length && packContent && Array.isArray(packContent.chapters)) {
    const book = overlayBookTexts(
      bookFromPack(
        packContent,
        nodes.map((n) => ({
          packRef: n.packRef,
          title: n.title,
          criteria: n.criteria as unknown as QuestCriteria,
        })),
      ),
      texts,
    );
    const localized = new Map(
      buildWalkthrough(book, pack.version, lang).chapters.map((c) => [c.id, c]),
    );
    return assemble(
      rows.map((r) => {
        const english = r.content as unknown as WalkthroughChapter;
        const chapter = localized.get(r.chapter) ?? overlayWalkthroughTexts(english, texts);
        return withNotes(chapter, asNotes(r.notes), { english, texts });
      }),
      pack.version,
    );
  }
  return assemble(
    rows.map((r) => {
      const english = r.content as unknown as WalkthroughChapter;
      return withNotes(overlayWalkthroughTexts(english, texts), asNotes(r.notes), {
        english,
        texts,
      });
    }),
    pack.version,
  );
}

/**
 * One short walkthrough tip for a quest in Minecraft chat (`/ql next`, 5.13), reading only its chapter.
 * Returns null when the pack has no walkthrough or the quest's step has no tip to add.
 */
export async function loadWalkthroughTip(
  db: Pick<Db, "packWalkthrough" | "knowledgePack" | "node" | "packText">,
  packId: string,
  chapterId: string,
  questId: string,
  lang = "en",
  opts: { texts?: ReadonlyMap<string, string> } = {},
): Promise<string | null> {
  const row = await db.packWalkthrough.findUnique({
    where: { packId_chapter: { packId, chapter: chapterId } },
    select: { content: true, notes: true },
  });
  if (!row) return null;
  const english = row.content as unknown as WalkthroughChapter;
  const notes = asNotes(row.notes);
  const engStep = english.steps.find((s) => s.quests.includes(questId));
  if (!engStep) return null;
  if (lang === "en") {
    const step = withNotes(english, notes).steps.find((s) => s.id === engStep.id);
    return step ? stepChatTip(step) : null;
  }
  const texts = opts.texts ?? (await loadTexts(db as Db, packId, lang));
  // Fast path when the step has an AI note: no quest nodes need to be read.
  const good = currentNotes(english, notes).steps[engStep.id];
  if (good?.details.length) {
    const step = withNotes(overlayWalkthroughTexts(english, texts), notes, {
      english,
      texts,
    }).steps.find((s) => s.id === engStep.id);
    return step ? stepChatTip(step) : null;
  }
  const pack = await db.knowledgePack.findUnique({
    where: { id: packId },
    select: { gameKey: true, content: true },
  });
  const packContent = pack?.content as unknown as PackContent | null;
  const chapterMeta = packContent?.chapters?.find((c) => c.id === chapterId);
  if (pack && packContent && chapterMeta) {
    const nodes = await db.node.findMany({
      where: { packId, packRef: { in: chapterMeta.quests.map((q) => ref.quest(q, pack.gameKey)) } },
      select: { packRef: true, title: true, criteria: true },
    });
    if (nodes.length) {
      const book = overlayBookTexts(
        bookFromPack(
          { groups: packContent.groups, chapters: [chapterMeta] },
          nodes.map((n) => ({
            packRef: n.packRef,
            title: n.title,
            criteria: n.criteria as unknown as QuestCriteria,
          })),
        ),
        texts,
      );
      const loc = buildWalkthrough(book, undefined, lang).chapters[0];
      if (loc) {
        const step = withNotes(loc, notes, { english, texts }).steps.find(
          (s) => s.id === engStep.id,
        );
        if (step) return stepChatTip(step);
      }
    }
  }
  const fallback = withNotes(overlayWalkthroughTexts(english, texts), notes, {
    english,
    texts,
  }).steps.find((s) => s.id === engStep.id);
  return fallback ? stepChatTip(fallback) : null;
}

export type NotesBatch = {
  packId: string;
  chapter: string;
  asked: string[];
  input: NonNullable<ReturnType<typeof nextNotesBatch>>["input"];
};

/** The next steps that have no AI note yet, in walkthrough order; null when every chapter has its notes. */
export async function nextNotes(db: Db, packId: string): Promise<NotesBatch | null> {
  const rows = await db.packWalkthrough.findMany({
    where: { packId, tries: { lt: NOTES_MAX_TRIES } },
    orderBy: { position: "asc" },
    select: { chapter: true, content: true, notes: true },
  });
  for (const r of rows) {
    const next = nextNotesBatch(r.content as unknown as WalkthroughChapter, asNotes(r.notes));
    if (next) return { packId, chapter: r.chapter, ...next };
  }
  return null;
}

/**
 * Keeps what the AI returned for the steps it was asked about, after `checkNotes`. When nothing passes,
 * the chapter counts a try. Returns what was kept and why the rest was turned down.
 */
export async function saveNotes(
  db: Db,
  packId: string,
  chapter: string,
  asked: string[],
  given: unknown,
): Promise<{ kept: number; rejected: string[] }> {
  const saved = await db.$transaction(async (tx) => {
    const row = await tx.packWalkthrough.findUnique({
      where: { packId_chapter: { packId, chapter } },
      select: { content: true, notes: true },
    });
    if (!row)
      return {
        kept: 0,
        rejected: [`chapter ${chapter} is not in the walkthrough`],
        changed: false,
      };
    const content = row.content as unknown as WalkthroughChapter;
    const { notes, kept, rejected } = checkNotes(content, asked, given);
    if (!kept.length && !notes.intro) {
      await tx.packWalkthrough.update({
        where: { packId_chapter: { packId, chapter } },
        data: { tries: { increment: 1 } },
      });
      return { kept: 0, rejected, changed: false };
    }
    const merged = addNotes(content, asNotes(row.notes), asked, notes);
    await tx.packWalkthrough.update({
      where: { packId_chapter: { packId, chapter } },
      data: { notes: json(merged), tries: 0 },
    });
    return { kept: kept.length, rejected, changed: true };
  });
  if (saved.changed) await syncPackWalkthroughTexts(db, packId);
  return { kept: saved.kept, rejected: saved.rejected };
}

/** How far the AI's notes are: steps with a note, of all. */
export async function notesProgress(db: Db, packId: string) {
  const rows = await db.packWalkthrough.findMany({
    where: { packId },
    select: { content: true, notes: true },
  });
  let steps = 0;
  let done = 0;
  for (const r of rows) {
    const c = r.content as unknown as WalkthroughChapter;
    steps += c.steps.length;
    done += Object.keys(currentNotes(c, asNotes(r.notes)).steps).length;
  }
  return { steps, done };
}
