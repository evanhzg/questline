// The default walkthrough in the database (5.6): a PackWalkthrough row per chapter of a pack. The import
// writes what the rules built; the runner's `walkthrough` job adds the AI's notes after `checkNotes`.
// Shared game data, written with the owner connection only (the app role may read it).
import { Prisma, type Db } from "@questline/db";
import {
  addNotes,
  assemble,
  checkNotes,
  currentNotes,
  nextNotesBatch,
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
  return db.$transaction(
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
      for (const c of w.chapters) {
        const old = asNotes(mine.get(c.id)?.notes) ?? asNotes(before.get(c.id)?.notes);
        const notes = old ? currentNotes(c, old) : null;
        const kept = notes ? Object.keys(notes.steps).length : 0;
        notesKept += kept;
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
        chapters: w.chapters.length,
        steps: w.counts.steps,
        notesKept,
        removed: gone.length,
      };
    },
    { timeout: 120_000 },
  );
}

/** A pack's walkthrough, chapters in order, with the AI's notes that still apply. Null before the import. */
export async function loadWalkthrough(
  db: Pick<Db, "packWalkthrough" | "knowledgePack">,
  packId: string,
): Promise<Walkthrough | null> {
  const [pack, rows] = await Promise.all([
    db.knowledgePack.findUnique({ where: { id: packId }, select: { version: true } }),
    db.packWalkthrough.findMany({
      where: { packId },
      orderBy: { position: "asc" },
      select: { content: true, notes: true },
    }),
  ]);
  if (!pack || !rows.length) return null;
  return assemble(
    rows.map((r) => withNotes(r.content as unknown as WalkthroughChapter, asNotes(r.notes))),
    pack.version,
  );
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
  return db.$transaction(async (tx) => {
    const row = await tx.packWalkthrough.findUnique({
      where: { packId_chapter: { packId, chapter } },
      select: { content: true, notes: true },
    });
    if (!row) return { kept: 0, rejected: [`chapter ${chapter} is not in the walkthrough`] };
    const content = row.content as unknown as WalkthroughChapter;
    const { notes, kept, rejected } = checkNotes(content, asked, given);
    if (!kept.length && !notes.intro) {
      await tx.packWalkthrough.update({
        where: { packId_chapter: { packId, chapter } },
        data: { tries: { increment: 1 } },
      });
      return { kept: 0, rejected };
    }
    const merged = addNotes(content, asNotes(row.notes), asked, notes);
    await tx.packWalkthrough.update({
      where: { packId_chapter: { packId, chapter } },
      data: { notes: json(merged), tries: 0 },
    });
    return { kept: kept.length, rejected };
  });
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
