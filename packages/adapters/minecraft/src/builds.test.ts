import { describe, expect, it } from "vitest";
import {
  asBuildsOps,
  BUILD_LIMITS,
  buildsByStep,
  buildsInput,
  checkBuilds,
  enrichBuild,
  tagLabel,
  type BuildContext,
  type BuildDraft,
  type ItemFacts,
} from "./builds";
import type { WalkthroughChapter, WalkthroughStep } from "./walkthrough";

const step = (id: string, title = `Step ${id}`): WalkthroughStep => ({
  id,
  title,
  quests: [id],
  optional: false,
  do: [{ quest: id, text: `Craft the ${title}` }],
  why: [],
  bring: [],
  minutes: 5,
  details: [],
  sig: `sig-${id}`,
});

const chapter: WalkthroughChapter = {
  id: "CH1",
  title: "Mekanism",
  group: "tech",
  position: 3,
  intro: "Machines that multiply ore.",
  needs: [],
  minutes: 60,
  quests: 2,
  steps: [step("S1", "Enrichment"), step("S2", "Purification")],
  details: [],
  items: ["mekanism:enrichment_chamber", "mekanism:steel_casing"],
};

const PACK = new Set([
  "mekanism:enrichment_chamber",
  "mekanism:steel_casing",
  "mekanism:basic_universal_cable",
  "mekanism:purification_chamber",
]);
const ctx = (taken: string[] = []): BuildContext => ({
  chapter,
  known: (id) => PACK.has(id),
  taken: new Set(taken),
});

const good = {
  key: "mekanism-ore-doubling",
  title: "Ore doubling line",
  kind: "processing",
  summary: "Two ingots per ore before you have the purification chamber.",
  step: "S1",
  machines: [{ item: "mekanism:enrichment_chamber", count: 2 }],
  materials: [{ item: "mekanism:basic_universal_cable", count: 8 }],
  steps: ["Place the two chambers side by side.", "Run cable from your generator to both."],
};

describe("checkBuilds", () => {
  it("keeps a draft that follows every rule", () => {
    const r = checkBuilds(ctx(), { builds: [good] });
    expect(r.rejected).toEqual([]);
    expect(r.builds).toEqual([{ ...good, chapter: "CH1" }]);
  });

  it("turns a draft down whole, saying why", () => {
    const bad = [
      { ...good, key: "Bad Key" },
      { ...good, key: "a-1", kind: "decoration" },
      { ...good, key: "a-2", step: "S9" },
      { ...good, key: "a-3", machines: [{ item: "mekanism:made_up", count: 1 }] },
      { ...good, key: "a-4", machines: [{ item: "mekanism:enrichment_chamber", count: 1.5 }] },
      { ...good, key: "a-5", machines: [] },
      { ...good, key: "a-6", steps: ["Only one step here."] },
      { ...good, key: "a-7", summary: "See https://example.com for more." },
      { ...good, key: "a-8", title: "A <b>bold</b> one" },
      {
        ...good,
        key: "a-9",
        machines: [{ item: "mekanism:purification_chamber", count: 1 }],
        materials: [],
      },
    ];
    const r = checkBuilds(ctx(), { builds: bad });
    expect(r.builds).toEqual([]);
    expect(r.rejected.map((x) => x.split(":")[0])).toEqual([
      "Bad Key",
      "a-1",
      "a-2",
      "a-3",
      "a-4",
      "a-5",
      "a-6",
      "a-7",
      "a-8",
      "a-9",
    ]);
    expect(r.rejected[3]).toContain("mekanism:made_up is not in the pack");
    expect(r.rejected[9]).toContain("no machine or material of this chapter's quests");
  });

  it("refuses a key already taken or given twice, and more than the limit per chapter", () => {
    expect(checkBuilds(ctx([good.key]), { builds: [good] }).rejected[0]).toContain("already");
    const many = Array.from({ length: BUILD_LIMITS.perChapter + 2 }, (_, i) => ({
      ...good,
      key: `k-${i}`,
    }));
    const r = checkBuilds(ctx(), { builds: [...many, { ...good, key: "k-0" }] });
    expect(r.builds).toHaveLength(BUILD_LIMITS.perChapter);
    expect(r.rejected).toHaveLength(3);
  });

  it("adds up an item named twice and reads nothing from a broken answer", () => {
    const r = checkBuilds(ctx(), {
      builds: [
        {
          ...good,
          machines: [
            { item: "mekanism:enrichment_chamber", count: 1 },
            { item: "mekanism:enrichment_chamber", count: 2 },
          ],
        },
      ],
    });
    expect(r.builds[0]?.machines).toEqual([{ item: "mekanism:enrichment_chamber", count: 3 }]);
    expect(checkBuilds(ctx(), null)).toEqual({ builds: [], rejected: [] });
    expect(checkBuilds(ctx(), { builds: "x" })).toEqual({ builds: [], rejected: [] });
  });
});

describe("enrichBuild", () => {
  const facts = new Map<string, ItemFacts>([
    [
      "mekanism:enrichment_chamber",
      {
        name: "Enrichment Chamber",
        scripted: true,
        recipe: {
          type: "minecraft:crafting_shaped",
          count: 1,
          ingredients: [
            { tag: "c:ingots/iron", count: 2 },
            { item: "mekanism:steel_casing", count: 1 },
          ],
        },
      },
    ],
    ["mekanism:steel_casing", { name: "Steel Casing" }],
  ]);
  const draft: BuildDraft = {
    ...(good as Omit<BuildDraft, "chapter" | "kind">),
    kind: "processing",
    chapter: "CH1",
    machines: [
      { item: "mekanism:enrichment_chamber", count: 2 },
      { item: "mekanism:purification_chamber", count: 1 },
    ],
  };

  it("names the parts, adds up what the machines cost and says what is missing", () => {
    const b = enrichBuild(draft, (id) => facts.get(id), new Date("2026-12-10T12:00:00Z"));
    expect(b.machines[0]).toMatchObject({ name: "Enrichment Chamber", scripted: true });
    expect(b.machines[1]).toEqual({
      item: "mekanism:purification_chamber",
      name: "Purification Chamber",
      count: 1,
    });
    expect(b.cost).toEqual([
      { tag: "c:ingots/iron", name: "Any iron ingots", count: 4 },
      { item: "mekanism:steel_casing", name: "Steel Casing", count: 2 },
    ]);
    expect(b.costGaps).toEqual({
      noRecipe: ["Purification Chamber"],
      scripted: ["Enrichment Chamber"],
    });
    expect(b.accepted).toBe("2026-12-10T12:00:00.000Z");
    expect(b.source).toBe("ai");
  });

  it("counts a recipe that makes several once per batch", () => {
    const f = new Map<string, ItemFacts>([
      ["a:pipe", { recipe: { type: "x", count: 8, ingredients: [{ item: "a:iron", count: 3 }] } }],
    ]);
    const b = enrichBuild({ ...draft, machines: [{ item: "a:pipe", count: 9 }] }, (id) =>
      f.get(id),
    );
    expect(b.cost).toEqual([{ item: "a:iron", name: "Iron", count: 6 }]);
  });
});

describe("helpers", () => {
  it("reads tags as a player would", () => {
    expect(tagLabel("c:ingots/iron")).toBe("Any iron ingots");
    expect(tagLabel("mekanism:alloys/basic")).toBe("Any basic alloys");
  });

  it("reads a builds proposal and nothing else", () => {
    expect(asBuildsOps({ reason: "x", changes: [] })).toBeNull();
    expect(asBuildsOps(null)).toBeNull();
    const ops = asBuildsOps({ kind: "builds", packId: "p", chapter: "c", builds: [] });
    expect(ops).toMatchObject({ kind: "builds", chapterTitle: "c", rejected: [] });
  });

  it("gives the AI the chapter's steps, items with names and the library", () => {
    const input = buildsInput(
      chapter,
      (id) => (id === "mekanism:steel_casing" ? "Steel Casing" : id),
      [{ key: "k", title: "T", kind: "power" }],
    );
    expect(input.steps.map((s) => s.step)).toEqual(["S1", "S2"]);
    expect(input.items).toContain("mekanism:steel_casing (Steel Casing)");
    expect(input.library).toEqual(["k: T (power)"]);
  });

  it("groups builds by step", () => {
    const m = buildsByStep([
      { step: "S1", key: "a" },
      { step: "S1", key: "b" },
      { step: "S2", key: "c" },
    ]);
    expect(m.get("S1")?.map((b) => b.key)).toEqual(["a", "b"]);
  });
});
