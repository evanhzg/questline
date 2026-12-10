import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "@questline/db";
import { parseQuestBook, type QuestBookFiles } from "./book";
import { importQuestBook } from "./load";
import { readQuestBookFiles } from "./read";
import { saveTranslations, untranslated } from "./texts";
import { buildWalkthrough, wtKey } from "./walkthrough";
import {
  importWalkthrough,
  loadWalkthrough,
  loadWalkthroughTip,
  nextNotes,
  NOTES_MAX_TRIES,
  notesProgress,
  saveNotes,
} from "./walkthrough-store";

const ready = !!process.env.DATABASE_URL;
const files = readQuestBookFiles(fileURLToPath(new URL("./fixtures/questbook", import.meta.url)));

/** The next pack version: the glowstone quest asks for more, so its step changes; the rest stays. */
const nextFiles = (f: QuestBookFiles): QuestBookFiles => ({
  ...f,
  chapters: f.chapters.map((c) =>
    c.file === "aether" ? { ...c, text: c.text.replace("count: 10", "count: 16") } : c,
  ),
});

describe.skipIf(!ready)("the walkthrough in the database", () => {
  const db = ready ? createDb(process.env.DATABASE_URL) : (null as never);
  const game = { key: `atmons-wt-${Date.now()}`, name: "All the Mons (walkthrough test)" };

  afterAll(async () => {
    if (!db) return;
    await db.packWalkthrough.deleteMany({ where: { pack: { gameKey: game.key } } });
    await db.packText.deleteMany({ where: { pack: { gameKey: game.key } } });
    await db.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await db.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await db.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await db.game.delete({ where: { key: game.key } });
    await db.$disconnect();
  });

  it("stores the walkthrough, takes checked notes and keeps them across pack versions", async () => {
    const book = parseQuestBook(files);
    const a = await importQuestBook(db, book, "1.0.0", game);
    const w = buildWalkthrough(book, "1.0.0");
    expect(await importWalkthrough(db, a.packId, w)).toEqual({
      chapters: 3,
      steps: w.counts.steps,
      notesKept: 0,
      removed: 0,
    });
    expect(await loadWalkthrough(db, a.packId)).toEqual(w);

    // The first batch is the first chapter's steps; the AI's notes go through the validator.
    const first = (await nextNotes(db, a.packId))!;
    expect(first.chapter).toBe(w.chapters[0]!.id);
    const aether = w.chapters.find((c) => c.title === "The Aether")!;
    const asked = aether.steps.map((s) => s.id);
    const saved = await saveNotes(db, a.packId, aether.id, asked, {
      steps: [
        { step: asked[0], details: [{ kind: "warning", text: "Mind the edge of the islands." }] },
        { step: asked[1], details: [{ kind: "tip", text: "See https://example.org" }] },
      ],
    });
    expect(saved.kept).toBe(2);
    expect(saved.rejected).toEqual([`step ${asked[1]} detail: a link`]);
    const shown = (await loadWalkthrough(db, a.packId))!;
    const steps = shown.chapters.find((c) => c.id === aether.id)!.steps;
    expect(steps[0]!.details.at(-1)).toEqual({
      kind: "warning",
      text: "Mind the edge of the islands.",
      source: "ai",
    });
    expect(steps[1]!.details.some((d) => d.source === "ai")).toBe(false);
    // Every asked step is now seen, the two answered and the ones the AI skipped.
    expect(await notesProgress(db, a.packId)).toEqual({
      steps: w.counts.steps,
      done: asked.length,
    });

    // 5.15: saved AI notes are synced into PackText, translated, and overlaid in loadWalkthrough & tip.
    const noteKey = wtKey.stepDetail(asked[0]!, "Mind the edge of the islands.");
    const todo = await untranslated(db, a.packId, "fr", 50);
    expect(todo).toContainEqual({ key: noteKey, text: "Mind the edge of the islands." });
    await saveTranslations(
      db,
      a.packId,
      "fr",
      [{ key: noteKey, text: "Mind the edge of the islands." }],
      [{ key: noteKey, text: "Attention au bord des îles." }],
    );
    const frShown = (await loadWalkthrough(db, a.packId, "fr"))!;
    const frAether = frShown.chapters.find((c) => c.id === aether.id)!;
    expect(frAether.intro).toContain("quêtes en");
    expect(frAether.steps[0]!.details.at(-1)).toEqual({
      kind: "warning",
      text: "Attention au bord des îles.",
      source: "ai",
    });
    expect(
      await loadWalkthroughTip(db, a.packId, aether.id, aether.steps[0]!.quests[0]!, "fr"),
    ).toBe("Attention au bord des îles.");

    // Nothing usable counts a try; after a few the chapter is left as the rules wrote it.
    const welcome = w.chapters[0]!;
    for (let i = 0; i < NOTES_MAX_TRIES; i++)
      expect((await saveNotes(db, a.packId, welcome.id, [welcome.steps[0]!.id], {})).kept).toBe(0);
    expect((await nextNotes(db, a.packId))!.chapter).not.toBe(welcome.id);

    // A new pack version: the glowstone quest is named after its task, so its step and the two that name
    // it (the one before opens it, the one after waits on it) change and lose their notes; the last stays.
    const next = parseQuestBook(nextFiles(files));
    const b = await importQuestBook(db, next, "1.1.0", game);
    const w2 = buildWalkthrough(next, "1.1.0");
    const r = await importWalkthrough(db, b.packId, w2);
    expect(r.notesKept).toBe(1);
    const glow = w2.chapters.find((c) => c.id === aether.id)!.steps[1]!;
    expect(glow.sig).not.toBe(aether.steps[1]!.sig);
    const again = (await loadWalkthrough(db, b.packId))!;
    expect(again.packVersion).toBe("1.1.0");
    const sources = again.chapters
      .find((c) => c.id === aether.id)!
      .steps.flatMap((s) => s.details.map((d) => d.source));
    expect(sources).not.toContain("ai");
    // Importing the same version again changes nothing.
    expect((await importWalkthrough(db, b.packId, w2)).notesKept).toBe(1);
    expect((await nextNotes(db, b.packId))!.chapter).toBe(welcome.id);
  });
});
