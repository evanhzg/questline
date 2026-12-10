import { describe, expect, it } from "vitest";
import type { RouteQuest, RouteStep } from "./route";
import {
  activeChanges,
  addedId,
  checkTailor,
  filterTags,
  haveCount,
  orderViolations,
  tailorBasis,
  tailorDue,
  tailorInput,
  tailoredSteps,
  tailorWalkthrough,
  TAILOR_LIMITS,
  TAILOR_PROPOSAL,
  type ActiveChange,
  type TailorChange,
  type TailorContext,
  type TailorInput,
} from "./tailor";
import { assemble, type WalkthroughChapter, type WalkthroughStep } from "./walkthrough";

const step = (
  id: string,
  quests: string[],
  extra: Partial<WalkthroughStep> = {},
): WalkthroughStep => ({
  id,
  title: `Step ${id}`,
  quests,
  optional: false,
  do: quests.map((q) => ({ quest: q, text: `Do ${q}` })),
  why: [],
  bring: [],
  minutes: 5,
  details: [],
  sig: id,
  ...extra,
});
const chapter = (id: string, steps: WalkthroughStep[]): WalkthroughChapter => ({
  id,
  title: `Chapter ${id}`,
  group: "",
  position: 0,
  intro: `Intro ${id}`,
  needs: [],
  minutes: 0,
  quests: 0,
  steps,
  details: [{ kind: "tip", text: `About ${id}`, source: "rules" }],
  items: [],
});
const q = (id: string, chapterId: string, deps: string[] = [], optional = false): RouteQuest => ({
  id,
  chapter: chapterId,
  dependencies: deps,
  requirement: "all_completed",
  optional,
  tasks: [{ type: "checkmark" }],
});
const route = (ids: string[]): RouteStep[] =>
  ids.map((quest, i) => ({
    quest,
    chapter: quest[0]!.toLowerCase(),
    minutes: 1,
    after: i + 1,
    unlocks: 0,
  }));

// Chapter A: a1, then a2 (needs A1), an optional a3 (needs A1), a4 (needs A2). Chapter B: b1, b2 (needs B1, A4).
const quests = [
  q("A1", "a"),
  q("A2", "a", ["A1"]),
  q("A3", "a", ["A1"], true),
  q("A4", "a", ["A2"]),
  q("B1", "b"),
  q("B2", "b", ["B1", "A4"]),
];
const glowstone = {
  item: "minecraft:glowstone",
  name: "Glowstone",
  count: 16,
  source: "book" as const,
};
const iron = {
  item: "or(item_tag(c:ingots/iron))",
  name: "Iron (tag)",
  count: 8,
  source: "book" as const,
};
const walkthrough = assemble([
  chapter("a", [
    step("a1", ["A1"], { bring: [glowstone] }),
    step("a2", ["A2"], { bring: [iron] }),
    step("a3", ["A3"], { optional: true }),
    step("a4", ["A4"]),
  ]),
  chapter("b", [step("b1", ["B1"]), step("b2", ["B2"])]),
]);
const base: TailorInput = {
  walkthrough,
  quests,
  // The route takes B1 between A1 and A2, so chapter A comes back after B.
  route: route(["A1", "B1", "A2", "A4", "B2"]),
  done: new Set(),
  inventory: null,
};
const ids = (t: ReturnType<typeof tailorWalkthrough>) => tailoredSteps(t).map((s) => s.id);
const change = (c: TailorChange, index = 0, proposal = "p1"): ActiveChange => ({
  ref: { proposal, index },
  change: c,
});

describe("what the player holds", () => {
  const inv = { "minecraft:glowstone": 9, "minecraft:iron_ingot": 5, "mekanism:ingot_osmium": 3 };
  const tags = new Map([["c:ingots/iron", ["minecraft:iron_ingot", "mekanism:ingot_iron"]]]);

  it("counts an item, a tag, a mod, and says when it cannot tell", () => {
    expect(haveCount("minecraft:glowstone", inv)).toBe(9);
    expect(haveCount("minecraft:dirt", inv)).toBe(0);
    expect(haveCount("or(item_tag(c:ingots/iron))", inv, tags)).toBe(5);
    expect(haveCount("or(item_tag(#c:ingots/iron),item(minecraft:glowstone))", inv, tags)).toBe(14);
    expect(haveCount("mod(mekanism)", inv)).toBe(3);
    // A tag the export has not given, a block tag, an "and" filter: not known.
    expect(haveCount("item_tag(c:gems/ruby)", inv, tags)).toBeNull();
    expect(haveCount("block_tag(minecraft:logs)", inv, tags)).toBeNull();
    expect(haveCount("and(item_tag(c:ingots/iron),mod(mekanism))", inv, tags)).toBeNull();
    expect(haveCount("something odd", inv)).toBeNull();
  });

  it("names the tags a filter needs", () => {
    expect(filterTags("or(item_tag(c:ingots/iron),item_tag(#c:gems))")).toEqual([
      "c:ingots/iron",
      "c:gems",
    ]);
    expect(filterTags("minecraft:glowstone")).toEqual([]);
  });
});

describe("the tailored walkthrough, by the rules", () => {
  it("follows the route, a chapter coming back as a new segment, its intro only once", () => {
    const t = tailorWalkthrough(base);
    // The optional a3 sits after a2, the route's step before it in chapter A.
    expect(ids(t)).toEqual(["a1", "b1", "a2", "a3", "a4", "b2"]);
    expect(t.segments.map((s) => s.chapterId)).toEqual(["a", "b", "a", "b"]);
    expect(new Set(t.segments.map((s) => s.id)).size).toBe(4);
    expect(t.segments[0]!.intro).toBe("Intro a");
    expect(t.segments[2]!.intro).toBe("");
    expect(t.segments[2]!.details).toEqual([]);
    // The optional step is left out of the minutes.
    expect(t.counts).toMatchObject({ steps: 6, minutes: 25, done: 0, outside: 0, ai: 0 });
  });

  it("leaves out what is done and what is off the route", () => {
    const t = tailorWalkthrough({
      ...base,
      done: new Set(["A1", "B1"]),
      // The goal is chapter A only: chapter B's steps are outside it.
      route: route(["A2", "A4"]),
    });
    expect(ids(t)).toEqual(["a2", "a3", "a4"]);
    expect(t.counts).toMatchObject({ done: 2, outside: 1 });
  });

  it("puts an optional step after what it needs, and drops it when its chapter is off the route", () => {
    // c1 is optional and first in its chapter, but needs D1 of another chapter, which the route takes later.
    const late = tailorWalkthrough({
      walkthrough: assemble([
        chapter("c", [step("c1", ["C1"], { optional: true }), step("c2", ["C2"])]),
        chapter("d", [step("d1", ["D1"])]),
      ]),
      quests: [q("C1", "c", ["D1"], true), q("C2", "c"), q("D1", "d")],
      route: route(["C2", "D1"]),
      done: new Set(),
      inventory: null,
    });
    expect(ids(late)).toEqual(["c2", "d1", "c1"]);
    const off = tailorWalkthrough({ ...base, route: route(["B1"]) });
    expect(ids(off)).toEqual(["b1"]);
  });

  it("keeps optional placement and minutes rules for hidden optional secret steps (5.14)", () => {
    const secretWalkthrough = assemble([
      chapter("a", [
        step("a1", ["A1"]),
        step("a2", ["A2"], { optional: true, secret: true }),
        step("a4", ["A4"]),
      ]),
      chapter("b", [step("b1", ["B1"])]),
    ]);
    const secretQuests = [
      q("A1", "a"),
      { ...q("A2", "a", ["A1"], true), hidden: "invisible" },
      q("A4", "a", ["A1"]),
      q("B1", "b"),
    ];
    const t = tailorWalkthrough({
      walkthrough: secretWalkthrough,
      quests: secretQuests,
      route: route(["A1", "A4", "B1"]),
      done: new Set(),
      inventory: null,
    });
    expect(ids(t)).toEqual(["a1", "a2", "a4", "b1"]);
    // Secret optional step stays marked secret and does not add to required minutes (5 + 5 + 5 = 15).
    expect(tailoredSteps(t).find((s) => s.id === "a2")).toMatchObject({
      optional: true,
      secret: true,
    });
    expect(t.counts).toMatchObject({ steps: 4, minutes: 15, outside: 0 });
    const aiInput = tailorInput(t, {
      goal: "the whole quest book",
      player: null,
      inventory: null,
      names: (x) => x,
      changes: [],
      done: 0,
      pace: null,
    });
    expect(aiInput.input.steps.find((s) => s.step === "a2")).toMatchObject({
      optional: true,
      secret: true,
    });
    // Drops when chapter A is off the route.
    const off = tailorWalkthrough({
      walkthrough: secretWalkthrough,
      quests: secretQuests,
      route: route(["B1"]),
      done: new Set(),
      inventory: null,
    });
    expect(ids(off)).toEqual(["b1"]);
  });

  it("checks what to bring against the inventory", () => {
    const t = tailorWalkthrough({
      ...base,
      inventory: { "minecraft:glowstone": 20, "minecraft:iron_ingot": 2 },
      tags: new Map([["c:ingots/iron", ["minecraft:iron_ingot"]]]),
    });
    const s = (id: string) => tailoredSteps(t).find((x) => x.id === id)!;
    expect(s("a1").tailor).toMatchObject({ have: [20], ready: true });
    expect(s("a2").tailor).toMatchObject({ have: [2], ready: false });
    // Nothing to bring is never "ready"; without an inventory nothing is known.
    expect(s("b1").tailor.ready).toBe(false);
    expect(s("a1").tailor.have).toEqual([20]);
    expect(tailoredSteps(tailorWalkthrough(base))[0]!.tailor).toMatchObject({
      have: [null],
      ready: false,
    });
  });

  it("marks a step the route cannot reach", () => {
    const r = route(["A1", "B1", "A2", "A4", "B2"]);
    r[4] = { ...r[4]!, blocked: true };
    const t = tailorWalkthrough({ ...base, route: r });
    expect(tailoredSteps(t).find((s) => s.id === "b2")!.tailor.blocked).toBe(true);
  });
});

describe("the AI's changes in force", () => {
  it("skips in this view only, moves, adds and notes", () => {
    const t = tailorWalkthrough({
      ...base,
      changes: [
        change({ op: "skip", step: "a3", reason: "You do not need the optional one." }),
        change({ op: "move", step: "b1", before: "a1", reason: "Start with B." }, 1),
        change(
          {
            op: "add",
            key: "glowstone-farm",
            after: "a1",
            title: "Set up a glowstone farm",
            do: ["Build it near your base."],
            bring: [{ item: "minecraft:glowstone", count: 4 }],
            reason: "You need a lot of glowstone.",
          },
          2,
        ),
        change({ op: "note", step: "a2", kind: "tip", text: "Smelt the iron you carry." }, 3),
      ],
    });
    expect(ids(t)).toEqual(["b1", "a1", addedId("glowstone-farm"), "a2", "a4", "b2"]);
    expect(t.skipped.map((s) => [s.step.id, s.reason])).toEqual([
      ["a3", "You do not need the optional one."],
    ]);
    const steps = tailoredSteps(t);
    expect(steps[0]!.tailor.moved).toEqual({
      ref: { proposal: "p1", index: 1 },
      reason: "Start with B.",
    });
    const added = steps[2]!;
    expect(added).toMatchObject({ quests: [], chapter: "a", title: "Set up a glowstone farm" });
    expect(added.tailor.added?.ref).toEqual({ proposal: "p1", index: 2 });
    expect(steps[3]!.tailor.notes).toEqual([
      { ref: { proposal: "p1", index: 3 }, kind: "tip", text: "Smelt the iron you carry." },
    ]);
    expect(t.counts).toMatchObject({ ai: 4, stale: 0 });
  });

  it("drops a change whose step is done, and a move that no longer respects the book", () => {
    const t = tailorWalkthrough({
      ...base,
      done: new Set(["A1"]),
      changes: [
        change({ op: "note", step: "a1", kind: "tip", text: "Done already, so not shown." }),
        // A4 needs A2: a move ahead of it no longer holds.
        change({ op: "move", step: "a4", before: "a2", reason: "Out of order." }, 1),
      ],
    });
    expect(ids(t)).toEqual(["b1", "a2", "a3", "a4", "b2"]);
    expect(t.counts).toMatchObject({ ai: 0, stale: 2 });
  });

  it("puts an added step first once the step it followed is done", () => {
    const t = tailorWalkthrough({
      ...base,
      done: new Set(["A1"]),
      changes: [
        change({
          op: "add",
          key: "x-y",
          after: "a1",
          title: "Something new",
          do: ["Do the new thing now."],
          bring: [],
          reason: "Because it helps now.",
        }),
      ],
    });
    expect(ids(t)[0]).toBe("ai:x-y");
  });

  it("reads the proposals: undone changes and finished steps are out, every key stays taken", () => {
    const ops = {
      kind: TAILOR_PROPOSAL,
      packId: "pk",
      changes: [
        { op: "skip", step: "a3", reason: "r" },
        { op: "add", key: "k-1", after: "a1", title: "t", do: [], bring: [], reason: "r" },
        { op: "note", step: "a2", kind: "tip", text: "n" },
      ],
      rejected: [],
      undone: [0],
      finished: [1],
    };
    const { active, keys } = activeChanges(
      [
        { id: "p1", ops },
        { id: "p2", ops: { ...ops, packId: "other" } },
        { id: "p3", ops: { kind: "builds" } },
      ],
      "pk",
    );
    expect(active).toEqual([{ ref: { proposal: "p1", index: 2 }, change: ops.changes[2] }]);
    expect([...keys]).toEqual(["k-1"]);
  });
});

describe("the validator", () => {
  const t = tailorWalkthrough(base);
  const ctx = (over: Partial<TailorContext> = {}): TailorContext => ({
    tailored: t,
    window: ids(t),
    quests: new Map(quests.map((x) => [x.id, x])),
    done: new Set(),
    known: (i) => i.startsWith("minecraft:"),
    takenKeys: new Set(["old-key"]),
    activeAdds: 0,
    ...over,
  });
  const reason = "A good enough reason.";

  it("keeps good changes", () => {
    const res = checkTailor(ctx(), {
      changes: [
        { op: "skip", step: "a3", reason },
        { op: "move", step: "b1", before: "a1", reason },
        {
          op: "add",
          key: "glowstone-farm",
          after: "a1",
          title: "Glowstone farm",
          do: ["Build the farm first."],
          bring: [{ item: "minecraft:glowstone", count: 4 }],
          reason,
        },
        { op: "note", step: "a2", kind: "warning", text: "Bring a pickaxe for this one." },
        { op: "note", step: "ai:glowstone-farm", kind: "tip", text: "Not on an added step." },
      ],
    });
    expect(res.changes.map((c) => c.op)).toEqual(["skip", "move", "add", "note"]);
    expect(res.rejected).toHaveLength(1);
    expect(res.rejected[0]).toMatch(/change 5 \(note\): step ai:glowstone-farm is an added step/);
  });

  it("turns down steps it was not shown, moves against the book and bad text", () => {
    const res = checkTailor(ctx({ window: ["a1", "a3", "b1", "a2"] }), {
      changes: [
        { op: "skip", step: "b2", reason },
        { op: "move", step: "a2", before: "a1", reason },
        { op: "skip", step: "a1", reason: "see https://example.com" },
        { op: "note", step: "a1", kind: "rant", text: "Not a kind we show." },
        { op: "note", step: "a1", kind: "tip", text: "short" },
        { op: "rewrite", step: "a1" },
        null,
      ],
    });
    expect(res.changes).toEqual([]);
    expect(res.rejected).toEqual([
      "change 1 (skip): step b2 is not one of the steps given",
      "change 2 (move): a2 would come before a quest it needs",
      "change 3 (skip): reason: a link",
      "change 4 (note): kind rant",
      "change 5 (note): text: too short",
      "change 6 (rewrite): unknown change",
      "change 7 (undefined): unknown change",
    ]);
  });

  it("checks added steps: key, items, lines, how many", () => {
    const add = (over: Record<string, unknown>) => ({
      op: "add",
      key: "a-new-one",
      after: "a1",
      title: "A new step",
      do: ["Do it like this."],
      bring: [],
      reason,
      ...over,
    });
    const res = checkTailor(ctx(), {
      changes: [
        add({ key: "old-key" }),
        add({ key: "Bad Key" }),
        add({ bring: [{ item: "mekanism:osmium", count: 1 }] }),
        add({ bring: [{ item: "minecraft:dirt", count: 0 }] }),
        add({ do: [] }),
        add({ title: "<b>loud</b>" }),
      ],
    });
    expect(res.changes).toEqual([]);
    expect(res.rejected.map((r) => r.replace(/^change \d \(add\): /, ""))).toEqual([
      "key old-key is already used",
      "key Bad Key",
      "mekanism:osmium is not an item of the pack",
      "count 0 for minecraft:dirt",
      "0 lines to do",
      "title: formatting codes or markup",
    ]);
    const full = checkTailor(ctx({ activeAdds: TAILOR_LIMITS.activeAdds }), { changes: [add({})] });
    expect(full.rejected[0]).toMatch(/already 10 added steps/);
  });

  it("keeps to the run's budget", () => {
    const notes = Array.from({ length: 20 }, (_, i) => ({
      op: "note",
      step: ids(t)[i % 6],
      kind: "tip",
      text: `A plain note number ${i}.`,
    }));
    const res = checkTailor(ctx(), { changes: notes });
    expect(res.changes.length).toBeLessThanOrEqual(TAILOR_LIMITS.note);
    const per = new Map<string, number>();
    for (const c of res.changes) if (c.op === "note") per.set(c.step, (per.get(c.step) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(TAILOR_LIMITS.notesPerStep);
    expect(checkTailor(ctx(), {}).changes).toEqual([]);
    expect(checkTailor(ctx(), null).changes).toEqual([]);
  });

  it("finds quests ahead of what they need", () => {
    const m = new Map(quests.map((x) => [x.id, x]));
    expect([...orderViolations([{ quests: ["A2"] }, { quests: ["A1"] }], m, new Set())]).toEqual([
      "A2",
    ]);
    expect([...orderViolations([{ quests: ["A2"] }], m, new Set())]).toEqual([]);
    expect([
      ...orderViolations([{ quests: ["A2"] }, { quests: ["A1"] }], m, new Set(["A1"])),
    ]).toEqual([]);
  });
});

describe("when to look again, and what the AI reads", () => {
  it("is due on the first look, five quests, a new chapter, place or items", () => {
    const t = tailorWalkthrough(base);
    const b = tailorBasis(t, 10, "minecraft:overworld");
    expect(tailorDue(null, b)).toBe("first look");
    expect(tailorDue(b, b)).toBeNull();
    expect(tailorDue(b, { ...b, done: 14 })).toBeNull();
    expect(tailorDue(b, { ...b, done: 15 })).toBe("5 quests done");
    expect(tailorDue(b, { ...b, chapter: "b" })).toBe("a new chapter");
    expect(tailorDue(b, { ...b, dimension: "minecraft:the_nether" })).toBe("a new dimension");
    const more = tailorBasis(
      tailorWalkthrough({ ...base, inventory: { "minecraft:glowstone": 3 } }),
      10,
      "minecraft:overworld",
    );
    expect(tailorDue(b, more)).toBe("items for the next steps changed");
    // Holding more than a step needs changes nothing.
    const full = (n: number) =>
      tailorBasis(
        tailorWalkthrough({ ...base, inventory: { "minecraft:glowstone": n } }),
        10,
        null,
      );
    expect(full(16).items).toBe(full(64).items);
  });

  it("gives the next steps, what the player holds and the changes in force", () => {
    const changes = [change({ op: "skip", step: "a3", reason: "Not needed." })];
    const t = tailorWalkthrough({
      ...base,
      inventory: { "minecraft:glowstone": 9, "minecraft:dirt": 500 },
      changes,
    });
    const { window, input } = tailorInput(t, {
      goal: "the whole book",
      player: {
        name: "Steve",
        dimension: "minecraft:overworld",
        pokedex: null,
        recipes: 3,
        milestones: [],
      },
      inventory: { "minecraft:glowstone": 9, "minecraft:dirt": 500 },
      names: (i) => i.split(":")[1]!,
      changes,
      done: 0,
      pace: 1.234,
    });
    expect(window).toEqual(["a1", "b1", "a2", "a4", "b2"]);
    expect(input.steps[0]).toMatchObject({
      step: "a1",
      chapter: "Chapter a",
      bring: ["16× Glowstone (minecraft:glowstone): you have 9"],
    });
    expect(input.steps[2]!.bring).toEqual([
      "8× Iron (tag) (or(item_tag(c:ingots/iron))): not known",
    ]);
    expect(input.inventory.map((i) => i.item)).toEqual(["minecraft:glowstone", "minecraft:dirt"]);
    expect(input.player).toMatchObject({ name: "Steve", questsDone: 0, pace: 1.23 });
    expect(input.yourChanges).toEqual(["skip a3 (Step a3): Not needed."]);
  });
});
