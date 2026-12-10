import { describe, expect, it } from "vitest";
import {
  buildRoute,
  goalString,
  paceFactors,
  parseGoal,
  questMinutes,
  taskMinutes,
  type RouteQuest,
} from "./route";

const q = (id: string, over: Partial<RouteQuest> = {}): RouteQuest => ({
  id,
  chapter: "c1",
  dependencies: [],
  requirement: "all_completed",
  optional: false,
  tasks: [{ type: "checkmark" }],
  ...over,
});
const route = (quests: RouteQuest[], extra: Partial<Parameters<typeof buildRoute>[0]> = {}) =>
  buildRoute({ quests, goal: { kind: "all" }, done: new Set(), skipped: new Set(), ...extra });
const ids = (r: ReturnType<typeof buildRoute>) => r.steps.map((s) => s.quest);

describe("goals", () => {
  it("round trip, and refuse what is not a goal", () => {
    for (const s of ["all", "chapter:getting_started", "quest:00AB00CD00EF0011"])
      expect(goalString(parseGoal(s)!)).toBe(s);
    expect(parseGoal("quest:zz")).toBeNull();
    expect(parseGoal("chapter:")).toBeNull();
    expect(parseGoal("chapter:a:b")).toBeNull();
    expect(parseGoal("everything")).toBeNull();
    expect(parseGoal("quest:00ab00cd00ef0011")).toEqual({
      kind: "quest",
      quest: "00AB00CD00EF0011",
    });
  });
});

describe("minutes", () => {
  it("grow with the count, and a quest takes at least a minute", () => {
    expect(taskMinutes({ type: "item", count: 64 })).toBeGreaterThan(
      taskMinutes({ type: "item", count: 1 }),
    );
    expect(taskMinutes({ type: "kill", count: 1000 })).toBe(40);
    expect(questMinutes({ tasks: [] })).toBe(1);
    expect(questMinutes({ tasks: [{ type: "location" }, { type: "checkmark" }] })).toBe(11);
  });
});

describe("the route", () => {
  it("never puts a quest before what it waits on", () => {
    const r = route([q("C", { dependencies: ["B"] }), q("B", { dependencies: ["A"] }), q("A")]);
    expect(ids(r)).toEqual(["A", "B", "C"]);
  });

  it("takes what opens the most for the time first", () => {
    const r = route([
      q("slow", { tasks: [{ type: "location" }] }),
      q("quick"),
      q("gate", { tasks: [{ type: "location" }] }),
      q("a", { dependencies: ["gate"] }),
      q("b", { dependencies: ["gate"] }),
      q("c", { dependencies: ["gate"] }),
    ]);
    expect(ids(r)[0]).toBe("quick");
    expect(ids(r).indexOf("gate")).toBeLessThan(ids(r).indexOf("slow"));
  });

  it("leaves out what is done, set aside, optional or hidden, and counts a set-aside quest as met", () => {
    const r = route(
      [
        q("done"),
        q("aside"),
        q("opt", { optional: true }),
        q("secret", { hidden: "invisible" }),
        q("next", { dependencies: ["done", "aside"] }),
      ],
      { done: new Set(["done"]), skipped: new Set(["aside"]) },
    );
    expect(ids(r)).toEqual(["next"]);
  });

  it("follows one-of and minimum rules by the cheapest way", () => {
    const quests = [
      q("far", { tasks: [{ type: "structure" }] }),
      q("near"),
      q("mid", { tasks: [{ type: "dimension" }] }),
      q("one", { dependencies: ["far", "near"], requirement: "one_completed" }),
      q("two", {
        dependencies: ["far", "near", "mid"],
        requirement: "all_completed",
        minRequired: 2,
      }),
    ];
    const r = buildRoute({
      quests,
      goal: { kind: "quest", quest: "two" },
      done: new Set(),
      skipped: new Set(),
    });
    expect(ids(r)).toEqual(["near", "mid", "two"]);
    const one = buildRoute({
      quests,
      goal: { kind: "quest", quest: "one" },
      done: new Set(),
      skipped: new Set(),
    });
    expect(ids(one)).toEqual(["near", "one"]);
  });

  it("limits to a chapter, or to one quest and what it needs", () => {
    const quests = [
      q("a"),
      q("b", { chapter: "c2" }),
      q("c", { chapter: "c2", dependencies: ["a"] }),
    ];
    // A chapter goal pulls in what its quests need from other chapters.
    expect(ids(route(quests, { goal: { kind: "chapter", chapter: "c2" } }))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(ids(route(quests, { goal: { kind: "chapter", chapter: "c1" } }))).toEqual(["a"]);
    expect(ids(route(quests, { goal: { kind: "quest", quest: "c" } }))).toEqual(["a", "c"]);
  });

  it("stays in the chapter it is in when the value is close", () => {
    const quests = [q("a1"), q("b1", { chapter: "c2" }), q("a2"), q("b2", { chapter: "c2" })];
    expect(ids(route(quests))).toEqual(["a1", "a2", "b1", "b2"]);
  });

  it("totals the whole route, and flags a quest it cannot reach", () => {
    const r = route(
      [q("a"), q("b", { dependencies: ["a"] }), q("lost", { dependencies: ["nowhere"] })],
      {
        limit: 1,
      },
    );
    expect(r.steps).toHaveLength(1);
    expect(r.remaining).toBe(3);
    expect(r.minutes).toBe(3);
    const all = route([q("lost", { dependencies: ["nowhere"], requirement: "all_completed" })]);
    // A dependency the book does not have is ignored, so the quest is simply open.
    expect(all.steps[0]).toMatchObject({ quest: "lost" });
    const stuck = route([q("x", { dependencies: ["y"] }), q("y", { dependencies: ["x"] })]);
    expect(stuck.steps.every((s) => s.blocked)).toBe(true);
  });

  it("scales minutes by the player's pace in the chapter", () => {
    const quests = [q("a"), q("b", { chapter: "c2" })];
    const r = route(quests, { pace: { byChapter: { c2: 3 }, overall: 2 } });
    const by = Object.fromEntries(r.steps.map((s) => [s.quest, s.minutes]));
    expect(by).toEqual({ a: 2, b: 3 });
  });
});

describe("pace", () => {
  const at = (min: number) => min * 60_000;
  const finished = (mins: number[], chapter = "c1") =>
    mins.map((m, i) => ({ id: `${chapter}${i}`, chapter, at: at(m) }));

  it("is the median gap against the default minutes", () => {
    // Six quests four minutes apart; each is worth 1 minute by default.
    const p = paceFactors(finished([0, 4, 8, 12, 16, 20]), () => 1);
    expect(p.byChapter.c1).toBe(4);
    expect(p.overall).toBe(4);
  });

  it("ignores batches and breaks, needs five gaps, and stays in range", () => {
    expect(paceFactors(finished([0, 4, 8, 12]), () => 1).overall).toBeNull();
    const batch = paceFactors(finished([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6]), () => 1);
    expect(batch.overall).toBeNull();
    const withBreak = paceFactors(finished([0, 2, 4, 400, 402, 404, 406, 408]), () => 1);
    expect(withBreak.overall).toBe(2);
    expect(paceFactors(finished([0, 60, 120, 180, 240, 300]), () => 1).overall).toBe(4);
    expect(paceFactors(finished([0, 1, 2, 3, 4, 5]), () => 20).overall).toBe(0.25);
  });

  it("keeps chapters apart", () => {
    const rows = [...finished([0, 2, 4, 6, 8, 10], "a"), ...finished([0, 10, 20, 30, 40, 50], "b")];
    const p = paceFactors(rows, () => 1);
    expect(p.byChapter).toEqual({ a: 2, b: 4 });
  });
});
