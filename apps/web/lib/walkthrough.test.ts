import { describe, expect, it } from "vitest";
import type { WalkthroughChapter, WalkthroughStep } from "@questline/minecraft";
import {
  DEFAULT_FILTERS,
  chapterProgress,
  detailLabel,
  holding,
  missingQuests,
  overallProgress,
  passesFilters,
  questHref,
  questLabel,
  sourceLabel,
  stepDone,
  stepMarks,
  terms,
  upNext,
  visibleChapters,
} from "./walkthrough";
import { kindLabel } from "./builds-view";

const step = (id: string, over: Partial<WalkthroughStep> = {}): WalkthroughStep => ({
  id,
  title: `Step ${id}`,
  quests: [id],
  optional: false,
  do: [{ quest: id, text: `Do ${id}` }],
  why: [],
  bring: [],
  minutes: 5,
  details: [],
  sig: "x",
  ...over,
});

const chapter = (id: string, steps: WalkthroughStep[], over = {}): WalkthroughChapter => ({
  id,
  title: `Chapter ${id}`,
  group: "",
  position: 0,
  intro: "",
  needs: [],
  minutes: 0,
  quests: steps.length,
  steps,
  details: [],
  items: [],
  ...over,
});

const done = (...ids: string[]) => new Set(ids);

describe("step state", () => {
  it("is done when all its quests are", () => {
    const s = step("A", { quests: ["A", "B"] });
    expect(stepDone(s, done("A"))).toBe(false);
    expect(missingQuests(s, done("A"))).toEqual(["B"]);
    expect(stepDone(s, done("A", "B"))).toBe(true);
    expect(missingQuests(s, done("A", "B"))).toEqual([]);
  });
  it("is never done without quests", () => {
    expect(stepDone(step("A", { quests: [] }), done())).toBe(false);
  });
});

describe("progress", () => {
  const c = chapter("c", [step("A"), step("B"), step("C", { optional: true })]);
  it("counts required steps and keeps optional ones apart", () => {
    expect(chapterProgress(c, done("A", "C"))).toEqual({
      done: 1,
      total: 2,
      optionalDone: 1,
      optional: 1,
    });
  });
  it("adds up the chapters and counts the finished ones", () => {
    const d = chapter("d", [step("D")]);
    expect(overallProgress([c, d], done("A", "B", "D"))).toEqual({
      done: 3,
      total: 3,
      chaptersDone: 2,
    });
    expect(overallProgress([c, d], done())).toEqual({ done: 0, total: 3, chaptersDone: 0 });
  });
});

describe("filters", () => {
  it("hides done steps, optional steps, and unrevealed secrets on request", () => {
    const opt = step("O", { optional: true });
    const sec = step("S", { optional: true, secret: true });
    expect(
      passesFilters(step("A"), done("A"), {
        hideDone: true,
        showOptional: true,
        showSecrets: false,
      }),
    ).toBe(false);
    expect(
      passesFilters(step("A"), done(), { hideDone: true, showOptional: true, showSecrets: false }),
    ).toBe(true);
    expect(
      passesFilters(opt, done(), { hideDone: false, showOptional: false, showSecrets: false }),
    ).toBe(false);
    expect(passesFilters(opt, done(), DEFAULT_FILTERS)).toBe(true);
    // Secrets stay hidden by default until Show secrets is on or the secret is done.
    expect(passesFilters(sec, done(), DEFAULT_FILTERS)).toBe(false);
    expect(
      passesFilters(sec, done(), { hideDone: false, showOptional: true, showSecrets: true }),
    ).toBe(true);
    expect(
      passesFilters(sec, done(), { hideDone: false, showOptional: false, showSecrets: true }),
    ).toBe(false);
    expect(passesFilters(sec, done("S"), DEFAULT_FILTERS)).toBe(true);
    expect(
      passesFilters(sec, done("S"), { hideDone: true, showOptional: true, showSecrets: false }),
    ).toBe(false);
  });
});

describe("search", () => {
  const chapters = [
    chapter("n", [
      step("A", {
        title: "Light the portal",
        why: ["Opens the Nether"],
        details: [{ kind: "warning", text: "Bring fire resistance", source: "ai" }],
      }),
      step("B", {
        title: "Mine iron",
        bring: [{ item: "minecraft:bucket", name: "Bucket", count: 1, source: "book" }],
      }),
    ]),
    chapter("t", [step("C", { title: "Plant trees" })], { title: "Éclair" }),
  ];
  it("lists everything without a query", () => {
    const v = visibleChapters(chapters, "  ", done(), DEFAULT_FILTERS);
    expect(v.map((x) => x.steps.length)).toEqual([2, 1]);
  });
  it("finds step title, why, bring and detail text, in any case", () => {
    expect(
      visibleChapters(chapters, "PORTAL", done(), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["A"]);
    expect(
      visibleChapters(chapters, "nether", done(), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["A"]);
    expect(
      visibleChapters(chapters, "resistance", done(), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["A"]);
    expect(
      visibleChapters(chapters, "bucket", done(), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["B"]);
  });
  it("needs every word, and drops chapters with no match", () => {
    expect(visibleChapters(chapters, "mine portal", done(), DEFAULT_FILTERS)).toEqual([]);
    expect(visibleChapters(chapters, "iron mine", done(), DEFAULT_FILTERS)).toHaveLength(1);
  });
  it("keeps every step of a chapter whose own text matches, ignoring accents", () => {
    const v = visibleChapters(chapters, "eclair", done(), DEFAULT_FILTERS);
    expect(v).toHaveLength(1);
    expect(v[0]?.chapterMatch).toBe(true);
    expect(v[0]?.steps).toHaveLength(1);
  });
  it("combines with the filters", () => {
    const v = visibleChapters(chapters, "iron", done("B"), {
      hideDone: true,
      showOptional: true,
      showSecrets: false,
    });
    expect(v).toEqual([]);
    expect(terms("  A  b ")).toEqual(["a", "b"]);
  });

  it("keeps hidden secrets out of search until Show secrets is enabled or completed", () => {
    const withSecret = [
      chapter("p", [
        step("P1", { title: "Jet Boots Upgrade" }),
        step("P2", { title: "Jet Boots", optional: true, secret: true }),
      ]),
    ];
    expect(
      visibleChapters(withSecret, "jet", done(), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["P1"]);
    expect(
      visibleChapters(withSecret, "jet", done("P2"), DEFAULT_FILTERS)[0]?.steps.map((s) => s.id),
    ).toEqual(["P1", "P2"]);
    expect(
      visibleChapters(withSecret, "jet", done(), {
        hideDone: false,
        showOptional: true,
        showSecrets: true,
      })[0]?.steps.map((s) => s.id),
    ).toEqual(["P1", "P2"]);
  });
});

describe("links", () => {
  it("points at the quest in its chapter", () => {
    expect(questHref("2F0A", "ABCDEF0123456789")).toBe("/atmons?chapter=2F0A#q-ABCDEF0123456789");
  });
  it("names a quest by its line, else its id", () => {
    const s = step("A", { do: [{ quest: "A", text: "Kill a pig" }] });
    expect(questLabel(s, "A")).toBe("Kill a pig");
    expect(questLabel(s, "Z")).toBe("Z");
  });
});

describe("walkthrough labels in French (5.13)", () => {
  it("translates detail kinds, sources, build kinds and holding counts", () => {
    expect(detailLabel("tip", "en")).toBe("Tip");
    expect(detailLabel("tip", "fr")).toBe("Astuce");
    expect(detailLabel("warning", "fr")).toBe("Attention");
    expect(detailLabel("checkpoint", "fr")).toBe("Étape clé");
    expect(sourceLabel("book", "fr")).toBe("Du livre de quêtes");
    expect(sourceLabel("rules", "fr")).toBe("Déduit du livre");
    expect(sourceLabel("ai", "fr")).toBe("Note IA");
    expect(kindLabel("farm", "fr")).toBe("Ferme");
    expect(kindLabel("power", "fr")).toBe("Énergie");
    expect(holding(10, null, "fr")).toBe("");
    expect(holding(10, 0, "fr")).toBe("vous n'en avez aucun");
    expect(holding(10, 4, "fr")).toBe("vous en avez 4, encore 6");
    expect(holding(10, 12, "fr")).toBe("vous en avez 12");
  });
});

describe("step marks (5.17.1)", () => {
  it("marks 3D, KEY, warnings, the AI's changes, then secret or optional", () => {
    const d = (kind: "tip" | "warning" | "checkpoint") => ({
      kind,
      text: "t",
      source: "book" as const,
    });
    expect(stepMarks(step("a"), false)).toEqual([]);
    expect(
      stepMarks(
        { ...step("a", { details: [d("checkpoint"), d("warning"), d("tip")], optional: true }) },
        true,
      ),
    ).toEqual(["3d", "key", "warn", "optional"]);
    expect(
      stepMarks({ ...step("a", { secret: true, optional: true }), tailor: { moved: {} } }, false),
    ).toEqual(["ai", "secret"]);
  });
});

describe("up next (5.16)", () => {
  const chapters = [
    chapter("c1", [step("a"), step("b", { optional: true }), step("c")]),
    chapter("c2", [step("d"), step("e")]),
  ];

  it("is the first step that counts and is not done, with the one after it", () => {
    const n = upNext(chapters, done("a"));
    expect(n).toMatchObject({ chapterId: "c1", position: 3, total: 5 });
    expect(n?.step.id).toBe("c");
    expect(n?.after?.id).toBe("d");
    // Optional steps are skipped; the last step has nothing after it.
    expect(upNext(chapters, done("a", "c", "d"))?.after).toBeNull();
    expect(upNext(chapters, done("a", "c", "d", "e"))).toBeNull();
  });

  it("counts a step the AI added until you finish it", () => {
    const added = { ...step("x", { quests: [] }), tailor: { added: { reason: "r" } } };
    const n = upNext([{ id: "t", steps: [added, step("y")] }], done());
    expect(n?.step.id).toBe("x");
  });
});
