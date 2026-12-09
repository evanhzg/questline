import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseQuestBook } from "./book";
import { buildGraph, diffQuests, packContent, questOf, questSignature, ref } from "./graph";
import { readQuestBookFiles } from "./read";

const book = parseQuestBook(
  readQuestBookFiles(fileURLToPath(new URL("./fixtures/questbook", import.meta.url))),
);
const g = buildGraph(book);
const into = (id: string) => g.edges.filter((e) => e.to === ref.quest(id));

describe("the quest graph", () => {
  it("has a node per quest that carries the quest, and edges to known nodes only", () => {
    expect(g.nodes).toHaveLength(12);
    const refs = new Set(g.nodes.map((n) => n.ref));
    expect(refs.size).toBe(12);
    expect(g.edges.every((e) => refs.has(e.from) && refs.has(e.to))).toBe(true);
    const n = g.nodes.find((x) => x.ref === ref.quest("5825892699A8DCB7"))!;
    expect(n.title).toBe("The Aether");
    expect(n.criteria).toMatchObject({
      kind: "quest",
      chapter: "24151251C8730F2E",
      dependencies: ["270BEFADE842144B"],
      description: ["Wow, it worked..."],
    });
    expect(questOf(n.ref)).toBe("5825892699A8DCB7");
    expect(questOf("mw4:x")).toBeUndefined();
  });

  it("needs every dependency by default", () => {
    expect(into("6214530BEC461C9D")).toEqual([
      { from: ref.quest("4E943465A0F727A9"), to: ref.quest("6214530BEC461C9D"), kind: "REQUIRES" },
      { from: ref.quest("012A8C905608C86E"), to: ref.quest("6214530BEC461C9D"), kind: "REQUIRES" },
    ]);
  });

  it("makes 'one of' and minimum rules N-of-M gates", () => {
    expect(into("290BC3C90F2A2C40").map((e) => [e.kind, e.n, e.m])).toEqual([
      ["N_OF_M", 1, 2],
      ["N_OF_M", 1, 2],
    ]);
    expect(into("6B772FA03562537A").map((e) => [e.kind, e.n, e.m])).toEqual([
      ["N_OF_M", 1, 2],
      ["N_OF_M", 1, 2],
    ]);
  });

  it("keeps chapters with their order and optional quests in the pack's content", () => {
    const c = packContent(book, "1.0");
    expect(c.id).toBe("atmons-quests@1.0");
    expect(c.counts).toEqual({ chapters: 3, quests: 12, tasks: 16, dependencies: 13 });
    expect(c.chapters[1]!.optional).toEqual(["22FCEAECFBC734DD"]);
    expect(c.diff).toBeUndefined();
  });
});

describe("diffing two versions", () => {
  const sig = (title: string, count: number, deps: string[] = []) =>
    questSignature(title, {
      optional: false,
      dependencies: deps,
      tasks: [{ id: "T", type: "item", title: "", target: "minecraft:stone", count }],
    });

  it("finds quests added, removed and changed, by id", () => {
    const before = new Map([
      ["A", sig("A", 1)],
      ["B", sig("B", 1)],
      ["C", sig("C", 1, ["A"])],
    ]);
    const after = new Map([
      ["A", sig("A", 1)],
      ["C", sig("C", 4, ["A"])],
      ["D", sig("D", 1)],
    ]);
    expect(diffQuests(before, after, "1.0")).toEqual({
      from: "1.0",
      added: 1,
      removed: ["B"],
      changed: ["C"],
      kept: 2,
    });
  });

  it("ignores the order dependencies are written in", () => {
    expect(sig("A", 1, ["X", "Y"])).toBe(sig("A", 1, ["Y", "X"]));
    expect(sig("A", 1)).not.toBe(sig("A renamed", 1));
  });
});
