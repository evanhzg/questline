import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseQuestBook, type Quest, type QuestBook } from "./book";
import { readQuestBookFiles } from "./read";
import {
  addNotes,
  bookFromPack,
  buildWalkthrough,
  chapterOrder,
  checkNotes,
  collectWalkthroughTexts,
  currentNotes,
  duration,
  fingerprint,
  groupSteps,
  hiddenQuestKind,
  inWalkthrough,
  listOf,
  nextNotesBatch,
  overlayBookTexts,
  overlayWalkthroughTexts,
  stepChatTip,
  textProblem,
  walkthroughMarkdown,
  withNotes,
  wtKey,
  WALKTHROUGH_FORMAT,
  type ChapterNotes,
} from "./walkthrough";
import { buildGraph, packContent } from "./graph";

const book = parseQuestBook(
  readQuestBookFiles(fileURLToPath(new URL("./fixtures/questbook", import.meta.url))),
);
const w = buildWalkthrough(book, "2.2.1");
const chapter = (title: string) => w.chapters.find((c) => c.title === title)!;
const stepOf = (quest: string) =>
  w.chapters.flatMap((c) => c.steps).find((s) => s.quests.includes(quest))!;

/** A quest for books made in a test. */
const q = (
  id: string,
  chapter: string,
  deps: string[] = [],
  extra: Partial<Quest> = {},
): Quest => ({
  id,
  chapter,
  title: `Quest ${id}`,
  titled: true,
  description: [],
  x: 0,
  y: Number.parseInt(id, 16),
  optional: false,
  dependencies: deps,
  requirement: "all_completed",
  tasks: [{ id: `${id}T`, type: "checkmark", title: "Check this off" }],
  rewards: [],
  ...extra,
});
const smallBook = (chapters: { id: string; quests: Quest[] }[]): QuestBook => ({
  groups: [],
  chapters: chapters.map((c, i) => ({
    id: c.id,
    file: c.id,
    title: `Chapter ${c.id}`,
    group: "",
    order: i,
    quests: c.quests.map((x) => x.id),
    links: [],
  })),
  quests: chapters.flatMap((c) => c.quests),
  report: {} as QuestBook["report"],
});

describe("words", () => {
  it("lists names and durations the way a person writes them", () => {
    expect(listOf(["A"])).toBe("A");
    expect(listOf(["A", "B"])).toBe("A and B");
    expect(listOf(["A", "B", "C"], 3, "or")).toBe("A, B or C");
    expect(listOf(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
    expect(duration(45)).toBe("45 min");
    expect(duration(120)).toBe("2 h");
    expect(duration(200)).toBe("3 h 20 min");
  });

  it("fingerprints text the same way every time", () => {
    expect(fingerprint("abc")).toBe(fingerprint("abc"));
    expect(fingerprint("abc")).not.toBe(fingerprint("abd"));
    expect(fingerprint("")).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("the walkthrough of the fixture book", () => {
  it("covers every chapter and every quest a player can see, once", () => {
    expect(w.format).toBe(WALKTHROUGH_FORMAT);
    expect(w.packVersion).toBe("2.2.1");
    expect(w.chapters.map((c) => c.title)).toEqual(["Welcome", "Getting Started", "The Aether"]);
    expect(w.chapters.map((c) => c.position)).toEqual([0, 1, 2]);
    const quests = w.chapters.flatMap((c) => c.steps.flatMap((s) => s.quests));
    expect(new Set(quests).size).toBe(quests.length);
    expect(quests.sort()).toEqual(book.quests.map((x) => x.id).sort());
    expect(w.counts).toMatchObject({ chapters: 3, quests: 12, steps: 10 });
  });

  it("keeps each quest after the quests of its chapter it depends on", () => {
    for (const c of w.chapters) {
      const at = new Map(c.steps.flatMap((s, i) => s.quests.map((x) => [x, i] as const)));
      for (const id of at.keys())
        for (const d of book.quests.find((x) => x.id === id)!.dependencies)
          if (at.has(d)) expect(at.get(d)!).toBeLessThan(at.get(id)!);
    }
  });

  it("says what to do, why and what to bring, from the book", () => {
    const first = stepOf("270BEFADE842144B");
    expect(first.title).toBe("Welcome to Cobblemon");
    expect(first.do).toEqual([{ quest: "270BEFADE842144B", text: "Earn the advancement Root" }]);
    expect(first.why).toEqual([
      "Opens 5 quests: The Aether, Reach a place, Guide Book and 2 more.",
      "Leads into The Aether.",
      "Rewards: 1 level.",
    ]);
    expect(first.details).toContainEqual(
      expect.objectContaining({ kind: "tip", source: "book", quest: "270BEFADE842144B" }),
    );
    expect(first.details).toContainEqual({
      kind: "checkpoint",
      text: "This opens The Aether.",
      source: "rules",
    });

    const glow = stepOf("3677156DC4D715D0");
    expect(glow.quests).toEqual(["3677156DC4D715D0", "127807B986E056C0"]);
    expect(glow.do.map((l) => l.text)).toEqual(["Get 10× Glowstone", "Kill 3× Sheepuff"]);
    expect(glow.bring).toEqual([
      { item: "minecraft:glowstone", name: "Glowstone", count: 10, source: "book" },
    ]);
  });

  it("adds the small details the book's rules imply", () => {
    const details = (id: string) => stepOf(id).details.map((d) => d.text);
    expect(details("290BC3C90F2A2C40")).toContain(
      "Any one of 10× Glowstone or Kill 3× Sheepuff opens it.",
    );
    expect(details("6B772FA03562537A")).toContain("Any 1 of the 2 quests before it opens it.");
    expect(details("7B758074DB4BD138")).toContain("Hidden in the quest book until it is done.");
    expect(details("22FCEAECFBC734DD")).toContain("You pick one item of its reward.");
    expect(stepOf("22FCEAECFBC734DD").optional).toBe(true);
    expect(stepOf("22FCEAECFBC734DD").do).toContainEqual({
      quest: "22FCEAECFBC734DD",
      text: "Reel Ins: 1",
      optional: true,
    });
  });

  it("ends each chapter on a checkpoint and says what it needs", () => {
    const aether = chapter("The Aether");
    expect(aether.needs).toEqual([chapter("Getting Started").id]);
    expect(aether.intro).toBe(
      "5 quests in 4 steps, about 47 min by the guide. Needs Getting Started first.",
    );
    expect(aether.steps.at(-1)!.details.at(-1)).toEqual({
      kind: "checkpoint",
      text: "The Aether done: 5 quests.",
      source: "rules",
    });
    expect(chapter("Getting Started").steps.at(-1)!.details.at(-1)!.text).toBe(
      "Getting Started done: 5 quests, plus 1 optional.",
    );
    expect(aether.items).toContain("minecraft:glowstone");
    expect(aether.items).toContain("aether:book_of_lore");
  });

  it("is the same every time it is built", () => {
    expect(buildWalkthrough(book, "2.2.1")).toEqual(w);
  });

  it("reads as Markdown", () => {
    const md = walkthroughMarkdown(w).join("\n");
    expect(md).toContain("## 3. The Aether (Exploration)");
    expect(md).toContain("### 3.2 10× Glowstone and Kill 3× Sheepuff");
    expect(md).toContain("Bring: 10× Glowstone.");
  });
});

describe("chapter order and steps", () => {
  it("moves a chapter after the one it needs, and keeps the game's order on a loop", () => {
    const b = smallBook([
      { id: "A", quests: [q("A1", "A", ["B1"])] },
      { id: "B", quests: [q("B1", "B")] },
      { id: "C", quests: [q("C1", "C", ["D1"])] },
      { id: "D", quests: [q("D1", "D", ["C1"])] },
    ]);
    expect(chapterOrder(b).map((c) => c.id)).toEqual(["B", "A", "C", "D"]);
    const loop = buildWalkthrough(b);
    expect(loop.chapters.find((c) => c.id === "C")!.details[0]!.text).toContain(
      "Some quests here wait on Chapter D, later in this walkthrough",
    );
    expect(loop.chapters.find((c) => c.id === "C")!.steps[0]!.details[0]!.text).toBe(
      "Needs Quest D1 from Chapter D, later in this walkthrough.",
    );
  });

  it("groups the quests one quest opens, up to six to a step", () => {
    const kids = Array.from({ length: 8 }, (_, i) => q(`B${i}`, "X", ["A0"]));
    const steps = groupSteps([q("A0", "X"), ...kids, q("C0", "X", ["B0", "B1"])]);
    expect(steps.map((s) => s.length)).toEqual([1, 6, 2, 1]);
  });

  it("leaves out editor notes and blank leftovers, and keeps secrets as marked optional steps", () => {
    const editor = q("A2", "A", [], {
      hidden: "invisible",
      optional: true,
      titled: false,
      title: "AllRightsReserved",
      description: [
        "As all AllTheMods packs are licensed under All Rights Reserved...",
        "This quest is intentionally hidden, if you're seeing this, you're in editing mode.",
      ],
      tasks: [{ id: "T2", type: "checkmark", title: "AllRightsReserved" }],
      rewards: [{ id: "R2", type: "xp", xp: 100 }],
    });
    const leftover = q("A3", "A", [], {
      hidden: "invisible",
      optional: true,
      titled: false,
      title: "Check this off",
      tasks: [{ id: "T3", type: "checkmark", title: "Check this off" }],
    });
    const visOpt = q("A4", "A", ["A1"], { optional: true, title: "Visible Optional" });
    const secretItem = q("A5", "A", ["A1"], {
      hidden: "invisible",
      optional: true,
      title: "Alloy Trident",
      tasks: [
        {
          id: "T5",
          type: "item",
          title: "Alloy Trident",
          target: "allthemodium:alloy_trident",
          count: 1,
        },
      ],
    });
    const secretEgg = q("A6", "A", ["A1"], {
      hidden: "invisible",
      optional: true,
      title: "Jet Boots",
      subtitle: "You thought using an Elytra was hard?",
      description: ["There's no way of using Jet Boots without taking damage..."],
      tasks: [
        {
          id: "T6",
          type: "advancement",
          title: "Advancement: Fly Into Wall",
          target: "pneumaticcraft:fly_into_wall",
        },
      ],
      rewards: [{ id: "R6", type: "xp", xp: 100 }],
    });
    expect(hiddenQuestKind(editor)).toBe("editor");
    expect(hiddenQuestKind(leftover)).toBe("leftover");
    expect(hiddenQuestKind(secretItem)).toBe("secret");
    expect(hiddenQuestKind(secretEgg)).toBe("secret");
    expect(inWalkthrough(editor)).toBe(false);
    expect(inWalkthrough(leftover)).toBe(false);
    expect(inWalkthrough(secretItem)).toBe(true);

    const b = smallBook([
      { id: "A", quests: [q("A1", "A"), editor, leftover, visOpt, secretItem, secretEgg] },
      {
        id: "B",
        quests: [
          q("B1", "B", [], {
            hidden: "invisible",
            optional: true,
            titled: false,
            title: "AllRightsReserved",
            tasks: [{ id: "TB", type: "checkmark", title: "AllRightsReserved" }],
          }),
        ],
      },
    ]);
    const out = buildWalkthrough(b, "2.2.1");
    expect(out.chapters.map((c) => c.id)).toEqual(["A"]);
    expect(out.counts.quests).toBe(4);
    const ch = out.chapters[0]!;
    // Secret optional quests are grouped separately from visible optional quests at the same depth.
    expect(
      ch.steps.map((s) => ({ quests: s.quests, optional: s.optional, secret: !!s.secret })),
    ).toEqual([
      { quests: ["A1"], optional: false, secret: false },
      { quests: ["A4"], optional: true, secret: false },
      { quests: ["A5", "A6"], optional: true, secret: true },
    ]);
    // Parent step does not spoil secret quests in "Opens ..." and keeps its required minutes untouched.
    expect(ch.steps[0]!.why).toEqual(["Opens 1 quest: Visible Optional."]);
    expect(ch.minutes).toBe(1);
    const sec = ch.steps[2]!;
    expect(sec.details).toContainEqual(
      expect.objectContaining({
        kind: "tip",
        source: "rules",
        quest: "A5",
        text: "Alloy Trident: hidden in the quest book until it is done.",
      }),
    );
    expect(walkthroughMarkdown(out).join("\n")).toContain("(optional, secret)");
    expect(nextNotesBatch(ch, null)?.input.steps.find((s) => s.step === "A5")).toMatchObject({
      optional: true,
      secret: true,
    });

    // French localization overlays PackText onto secret steps via the 5.13 path.
    const loneSecretBook = smallBook([
      {
        id: "S",
        quests: [
          q("S1", "S"),
          q("S2", "S", ["S1"], {
            hidden: "invisible",
            optional: true,
            title: "Hidden Craft",
            description: ["Secret tip."],
            tasks: [
              { id: "TS2", type: "item", title: "Alloy Trident", target: "mod:trident", count: 1 },
            ],
          }),
        ],
      },
    ]);
    const fr = buildWalkthrough(
      overlayBookTexts(
        loneSecretBook,
        new Map([
          ["quest.S2.title", "Artisanat caché"],
          ["quest.S2.quest_desc", "Astuce secrète."],
          ["task.TS2.title", "Trident en alliage"],
        ]),
      ),
      "2.2.1",
      "fr",
    );
    const frSec = fr.chapters[0]!.steps[1]!;
    expect(frSec).toMatchObject({ title: "Artisanat caché", optional: true, secret: true });
    expect(frSec.do[0]!.text).toBe("Obtenir Trident en alliage");
    expect(frSec.why).toEqual([
      "Secret optionnel : caché dans le livre de quêtes jusqu'à ce qu'il soit terminé.",
    ]);
    expect(frSec.details).toContainEqual({
      kind: "tip",
      text: "Astuce secrète.",
      source: "book",
      quest: "S2",
    });
  });

  it("warns about a hand-in worth automating", () => {
    const b = smallBook([
      {
        id: "A",
        quests: [
          q("A1", "A", [], {
            tasks: [
              {
                id: "T",
                type: "item",
                title: "4,096× Cobblestone",
                target: "minecraft:cobblestone",
                count: 4096,
              },
            ],
          }),
        ],
      },
    ]);
    expect(buildWalkthrough(b).chapters[0]!.steps[0]!.details).toContainEqual({
      kind: "warning",
      text: "4,096× Cobblestone is a lot to gather by hand: worth automating first.",
      source: "rules",
      quest: "A1",
    });
  });
});

describe("the AI's notes", () => {
  const aether = chapter("The Aether");
  const [s1, s2] = aether.steps;
  const asked = [s1!.id, s2!.id];

  it("keeps notes that follow the rules and lists the rest", () => {
    const { notes, kept, rejected } = checkNotes(aether, asked, {
      intro: "The Aether is a sky dimension: bring blocks to build bridges between islands.",
      steps: [
        {
          step: s1!.id,
          why: "It is the way into the whole chapter.",
          details: [
            { kind: "warning", text: "Falling off an island drops you back to the Overworld." },
            { kind: "tip", text: "See https://example.org for a map." },
            { kind: "rumour", text: "Something the validator does not know." },
            { kind: "tip", text: "&6Gold text is not allowed." },
          ],
          bring: [
            { item: "minecraft:glowstone", count: 4 },
            { item: "minecraft:diamond_pickaxe", count: 1 },
            { item: "aether:book_of_lore", count: 0 },
          ],
        },
        {
          step: "0000000000000000",
          details: [{ kind: "tip", text: "A step nobody asked about." }],
        },
        { step: s2!.id, details: [], bring: [{ item: "minecraft:glowstone", count: 6 }] },
      ],
    });
    expect(kept).toEqual(asked);
    expect(notes.intro).toMatch(/^The Aether is a sky dimension/);
    expect(notes.steps[s1!.id]).toEqual({
      sig: s1!.sig,
      why: "It is the way into the whole chapter.",
      details: [
        { kind: "warning", text: "Falling off an island drops you back to the Overworld." },
      ],
      bring: [{ item: "minecraft:glowstone", count: 4 }],
    });
    // The step already asks for glowstone, so the note adds nothing there.
    expect(notes.steps[s2!.id]!.bring).toEqual([]);
    expect(rejected).toEqual([
      `step ${s1!.id} detail: a link`,
      `step ${s1!.id} detail: kind rumour`,
      `step ${s1!.id} detail: formatting codes or markup`,
      `step ${s1!.id} bring: minecraft:diamond_pickaxe is not an item of this chapter`,
      `step ${s1!.id} bring: count 0`,
      "step 0000000000000000: not asked about",
    ]);
  });

  it("turns down text that is too short, too long or a list of lines", () => {
    expect(textProblem("ok", 400)).toBe("too short");
    expect(textProblem("x".repeat(401), 400)).toBe("too long");
    expect(textProblem("one\ntwo\nthree\nfour", 400)).toBe("too many lines");
    expect(textProblem("Use a <b>bold</b> word", 400)).toBe("formatting codes or markup");
    expect(textProblem("A plain and useful tip.", 400)).toBeNull();
  });

  it("caps the details per step and ignores a garbled answer", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({
      kind: "tip",
      text: `Useful tip number ${i}.`,
    }));
    const r = checkNotes(aether, asked, { steps: [{ step: s1!.id, details: many }] });
    expect(r.notes.steps[s1!.id]!.details).toHaveLength(4);
    expect(r.rejected).toHaveLength(2);
    expect(checkNotes(aether, asked, "not json at all")).toEqual({
      notes: { steps: {} },
      kept: [],
      rejected: [],
    });
  });

  it("shows notes after the rules' own, marked as the AI's, and drops them when the step changes", () => {
    const { notes } = checkNotes(aether, asked, {
      steps: [{ step: s1!.id, details: [{ kind: "tip", text: "Bring food for the trip." }] }],
    });
    const merged = addNotes(aether, null, asked, notes);
    // The step the AI skipped is marked as seen, with nothing to add.
    expect(merged.steps[s2!.id]).toEqual({ sig: s2!.sig, details: [], bring: [] });
    const shown = withNotes(aether, merged);
    expect(shown.steps[0]!.details.at(-1)).toEqual({
      kind: "tip",
      text: "Bring food for the trip.",
      source: "ai",
    });

    const changed = {
      ...aether,
      steps: aether.steps.map((s, i) => (i ? s : { ...s, sig: "changed" })),
    };
    expect(currentNotes(changed, merged).steps[s1!.id]).toBeUndefined();
    expect(withNotes(changed, merged).steps[0]!.details).toEqual(s1!.details);
  });

  it("asks for the steps that have no note yet, a batch at a time", () => {
    const first = nextNotesBatch(aether, null, 100_000, 2)!;
    expect(first.asked).toEqual(asked);
    expect(first.input.chapter).toMatchObject({ title: "The Aether", wantIntro: true });
    expect(first.input.items).toEqual(aether.items);
    expect(first.input.steps[0]).toMatchObject({ step: s1!.id, do: ["Visit The Aether"] });
    const notes: ChapterNotes = addNotes(aether, null, asked, {
      intro: "An intro long enough.",
      steps: {},
    });
    const second = nextNotesBatch(aether, notes, 100_000, 2)!;
    expect(second.asked).toEqual(aether.steps.slice(2).map((s) => s.id));
    expect(second.input.chapter).not.toHaveProperty("wantIntro");
    // One step at least, even when it alone is over the size.
    expect(nextNotesBatch(aether, null, 1)!.asked).toHaveLength(1);
    const all = addNotes(
      aether,
      notes,
      aether.steps.map((s) => s.id),
      { steps: {} },
    );
    expect(nextNotesBatch(aether, all)).toBeNull();
  });
});

describe("walkthrough in French (5.13)", () => {
  it("lists names in French with et/ou and autres", () => {
    expect(listOf(["A", "B"], 3, "and", "fr")).toBe("A et B");
    expect(listOf(["A", "B", "C"], 3, "or", "fr")).toBe("A, B ou C");
    expect(listOf(["A", "B", "C", "D"], 3, "and", "fr")).toBe("A, B, C et 1 autre");
    expect(listOf(["A", "B", "C", "D", "E"], 3, "and", "fr")).toBe("A, B, C et 2 autres");
  });

  it("rebuilds from stored pack data, overlays PackText and renders rules in French", () => {
    const content = packContent(book, "2.2.1");
    const graph = buildGraph(book);
    const rebuilt = bookFromPack(
      content,
      graph.nodes.map((n) => ({ packRef: n.ref, title: n.title, criteria: n.criteria })),
    );
    const aetherChapter = book.chapters.find((c) => c.title === "The Aether")!;
    const texts = new Map<string, string>([
      [`chapter.${aetherChapter.id}.title`, "&bL'Éther&r"],
      ["quest.270BEFADE842144B.title", "Bienvenue dans Cobblemon"],
      [
        "quest.270BEFADE842144B.quest_desc",
        "Commencez votre aventure.\\nCapturez votre premier Pokémon.",
      ],
    ]);
    const fr = buildWalkthrough(overlayBookTexts(rebuilt, texts), "2.2.1", "fr");
    const frAether = fr.chapters.find((c) => c.id === aetherChapter.id)!;
    expect(frAether.title).toBe("L'Éther");
    expect(frAether.intro).toContain("5 quêtes en 4 étapes");
    expect(frAether.intro).toContain("selon le guide");
    expect(frAether.intro).toContain("Nécessite d'abord");
    expect(frAether.steps.at(-1)!.details.at(-1)!.text).toBe("L'Éther terminé : 5 quêtes.");

    const first = fr.chapters.flatMap((c) => c.steps).find((s) => s.id === "270BEFADE842144B")!;
    expect(first.title).toBe("Bienvenue dans Cobblemon");
    expect(first.do[0]!.text).toBe("Obtenir le progrès Root");
    expect(first.why[0]).toBe(
      "Débloque 5 quêtes : The Aether, Reach a place, Guide Book et 2 autres.",
    );
    expect(first.why[1]).toBe("Mène vers L'Éther.");
    expect(first.why[2]).toBe("Récompenses : 1 niveau.");
    expect(first.details).toContainEqual({
      kind: "tip",
      text: "Commencez votre aventure.\nCapturez votre premier Pokémon.",
      source: "book",
      quest: "270BEFADE842144B",
    });
    expect(first.details).toContainEqual({
      kind: "checkpoint",
      text: "Cela débloque L'Éther.",
      source: "rules",
    });

    // Glowstone & Sheepuff step: French task verbs, English item/mob names kept intact.
    const glow = fr.chapters.flatMap((c) => c.steps).find((s) => s.id === "3677156DC4D715D0")!;
    expect(glow.do.map((l) => l.text)).toEqual(["Obtenir 10× Glowstone", "Tuer 3× Sheepuff"]);
  });

  it("collects AI notes for translation and overlays French translations using the English sig", () => {
    const aetherEn = chapter("The Aether");
    const [s1] = aetherEn.steps;
    const notes: ChapterNotes = {
      intro: "Bring blocks to bridge between islands.",
      steps: {
        [s1!.id]: {
          sig: s1!.sig,
          why: "Opens the whole sky dimension.",
          details: [{ kind: "warning", text: "Watch your step near the edge." }],
          bring: [],
        },
      },
    };
    const entries = collectWalkthroughTexts([{ chapter: aetherEn.id, content: aetherEn, notes }]);
    expect(entries.get(wtKey.chapterIntro(aetherEn.id))).toBe(notes.intro);
    expect(entries.get(wtKey.stepWhy(s1!.id))).toBe("Opens the whole sky dimension.");
    const detailKey = wtKey.stepDetail(s1!.id, "Watch your step near the edge.");
    expect(entries.get(detailKey)).toBe("Watch your step near the edge.");

    const frAether = buildWalkthrough(book, "2.2.1", "fr").chapters.find(
      (c) => c.id === aetherEn.id,
    )!;
    // Partial translation: detail translated, why falls back to English.
    const texts = new Map<string, string>([
      [wtKey.chapterIntro(aetherEn.id), "Apportez des blocs pour relier les îles."],
      [detailKey, "Attention au vide près des bords."],
    ]);
    const shown = withNotes(frAether, notes, { english: aetherEn, texts });
    expect(shown.details.at(-1)).toEqual({
      kind: "tip",
      text: "Apportez des blocs pour relier les îles.",
      source: "ai",
    });
    expect(shown.steps[0]!.why.at(-1)).toBe("Opens the whole sky dimension.");
    expect(shown.steps[0]!.details.at(-1)).toEqual({
      kind: "warning",
      text: "Attention au vide près des bords.",
      source: "ai",
    });

    // Fallback overlay without quest nodes still translates chapter and book details.
    const fb = overlayWalkthroughTexts(
      aetherEn,
      new Map([[`chapter.${aetherEn.id}.title`, "L'Éther"]]),
    );
    expect(fb.title).toBe("L'Éther");
  });

  it("picks a concise chat tip for /ql next, preferring AI notes then rules/book/why", () => {
    expect(
      stepChatTip({
        details: [
          { kind: "tip", text: "Book line 1\nBook line 2", source: "book" },
          { kind: "warning", text: "AI warning first.", source: "ai" },
        ],
        why: ["Opens 1 quest."],
      }),
    ).toBe("AI warning first.");
    expect(
      stepChatTip({
        details: [{ kind: "tip", text: "First line of description\nSecond line", source: "book" }],
        why: ["Opens 1 quest."],
      }),
    ).toBe("First line of description");
    expect(stepChatTip({ details: [], why: ["Débloque 2 quêtes."] })).toBe("Débloque 2 quêtes.");
    expect(stepChatTip({ details: [], why: [] })).toBeNull();
    const longTip = stepChatTip(
      { details: [{ kind: "tip", text: "mot ".repeat(80), source: "ai" }], why: [] },
      40,
    )!;
    expect(longTip.length).toBeLessThanOrEqual(40);
    expect(longTip.endsWith("…")).toBe(true);
  });
});
