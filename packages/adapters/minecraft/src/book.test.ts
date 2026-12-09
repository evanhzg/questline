import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  dependencyOrder,
  descriptionLines,
  humanize,
  objectId,
  parseQuestBook,
  plain,
  type Quest,
} from "./book";
import { packVersionNear, questsDir, readQuestBookFiles } from "./read";

const FIXTURE = fileURLToPath(new URL("./fixtures/questbook", import.meta.url));
const book = parseQuestBook(readQuestBookFiles(FIXTURE));
const quest = (id: string) => book.quests.find((q) => q.id === id)!;
const task = (id: string) => book.quests.flatMap((q) => q.tasks).find((t) => t.id === id)!;

describe("ids", () => {
  it("reads hex strings and the longs older files wrote, as 16 upper-case hex digits", () => {
    expect(objectId("270befade842144b")).toBe("270BEFADE842144B");
    expect(objectId("1A")).toBe("000000000000001A");
    expect(objectId(487623848494439020n)).toBe("06C4634E81851A6C");
    expect(objectId(26)).toBe("000000000000001A");
    expect(objectId(-1)).toBe("FFFFFFFFFFFFFFFF");
    expect(objectId(-6355363837720688303n)).toBe("A7CD3643024B8951");
    expect(objectId("not an id")).toBeUndefined();
    expect(objectId(1.5)).toBeUndefined();
  });
});

describe("text", () => {
  it("drops colour codes but keeps an escaped ampersand", () => {
    expect(plain("&aWelcome to &lCobblemon&r!")).toBe("Welcome to Cobblemon!");
    expect(plain("Extended \\& Advanced AE")).toBe("Extended & Advanced AE");
    expect(plain("§6Gold§r & Co")).toBe("Gold & Co");
  });

  it("makes names from ids", () => {
    expect(humanize("minecraft:oak_log")).toBe("Oak Log");
    expect(humanize("#c:ingots/iron")).toBe("Iron");
    expect(humanize("aether:the_aether")).toBe("The Aether");
  });

  it("turns a description into lines: pictures out, page breaks as blank lines, links kept", () => {
    expect(descriptionLines(quest("270BEFADE842144B").description)).toEqual(
      quest("270BEFADE842144B").description,
    );
    expect(quest("270BEFADE842144B").description).toEqual([
      "Welcome to All the Mons!",
      "",
      "Read the &Cobblepedia",
      "",
      "then catch your first Pokémon.",
      "",
      "Guide (https://example.org/guide)",
    ]);
    expect(descriptionLines(["", "a", "", "", "b", ""])).toEqual(["a", "", "b"]);
    expect(descriptionLines("one line")).toEqual(["one line"]);
    expect(descriptionLines(undefined)).toEqual([]);
  });
});

describe("the fixture quest book", () => {
  it("reads every chapter, quest, task and dependency, with nothing unknown", () => {
    expect(book.report).toMatchObject({
      chapters: 3,
      quests: 12,
      tasks: 16,
      tasksByType: {
        item: 3,
        checkmark: 1,
        kill: 1,
        dimension: 1,
        advancement: 2,
        structure: 1,
        biome: 1,
        observation: 1,
        stat: 1,
        location: 1,
        forge_energy: 1,
        xp: 1,
        custom: 1,
      },
      rewards: 9,
      rewardsByType: { item: 3, xp: 1, xp_levels: 1, random: 1, choice: 1, loot: 1, toast: 1 },
      dependencies: 13,
      taskDependencies: 1,
      optional: 1,
      hidden: 2,
      unknownTaskTypes: [],
      unknownRewardTypes: [],
      unresolved: [],
      unknownFields: {},
      problems: [],
    });
  });

  it("orders groups as listed, ungrouped chapters first, and names them from the language file", () => {
    expect(book.groups).toEqual([
      { id: "52E24F4D0DDFF37E", title: "Cobblemon" },
      { id: "5A4775CCD6D26C80", title: "Exploration" },
    ]);
    expect(book.chapters.map((c) => [c.title, c.group, c.subtitle])).toEqual([
      ["Welcome", "", undefined],
      ["Getting Started", "52E24F4D0DDFF37E", "Your first steps"],
      ["The Aether", "5A4775CCD6D26C80", undefined],
    ]);
    expect(book.chapters[1]!.links).toEqual(["5825892699A8DCB7"]);
    expect(book.chapters[1]!.icon).toBe("cobblemon:poke_ball");
  });

  it("lists a chapter's quests after what they depend on, then as drawn", () => {
    expect(book.chapters[1]!.quests).toEqual([
      "270BEFADE842144B", // the root
      "012A8C905608C86E", // depth 1, y -2.5
      "22FCEAECFBC734DD", // depth 1, y -0.5
      "4E943465A0F727A9", // depth 1, y 1.0
      "6214530BEC461C9D", // after two of depth 1
      "7B758074DB4BD138",
    ]);
  });

  it("names quests from the language file, else after their first task", () => {
    expect(quest("270BEFADE842144B")).toMatchObject({
      title: "Welcome to Cobblemon",
      titled: true,
      subtitle: "Gotta catch 'em all",
    });
    expect(quest("4E943465A0F727A9")).toMatchObject({ title: "Guide Book", titled: false });
    expect(quest("3677156DC4D715D0").title).toBe("10× Glowstone");
    expect(quest("2B9F7A1C0E4D5F60").title).toBe("Read the rules");
  });

  it("reads each task type with its target and count", () => {
    expect(task("627ADA33FEF51C73")).toEqual({
      id: "627ADA33FEF51C73",
      type: "item",
      title: "Guide Book",
      target: "patchouli:guide_book",
      count: 1,
    });
    expect(task("06D7446522B1CF78")).toMatchObject({
      title: "16× Apricorns (tag)",
      target: "or(item_tag(cobblemon:apricorns))",
      count: 16,
    });
    expect(task("5F3EC459B169A873")).toMatchObject({
      type: "stat",
      target: "cobblemon:reel_ins",
      count: 1,
      optional: true,
    });
    expect(task("127807B986E056CB")).toMatchObject({
      title: "Kill 3× Sheepuff",
      target: "aether:sheepuff",
      count: 3,
    });
    expect(task("6A0B50A408726C45")).toMatchObject({
      title: "Visit The Aether",
      target: "aether:the_aether",
    });
    expect(task("08AC2537F326D9C8")).toMatchObject({ target: "cobblemon:root" });
    expect(task("75C0A362F2FC3118")).toMatchObject({
      title: "Find Poke Center",
      target: "allthemons:poke_center",
    });
    expect(task("290BC3C90F2A2C42")).toMatchObject({ target: "aether:skyroot_meadow" });
    expect(task("262F74C837037298")).toMatchObject({
      title: "Look at Ambrosium Ore",
      target: "aether:ambrosium_ore",
    });
    expect(task("6B772FA03562537D")).toMatchObject({
      type: "location",
      target: "minecraft:overworld",
    });
    expect(task("24146672439051F5")).toMatchObject({ title: "Store 1,000,000 FE", count: 1e6 });
    expect(task("3710D647993D8DE7")).toMatchObject({ title: "Gain 5 levels", count: 5 });
    expect(task("4E9620F93F7144CB")).toMatchObject({ type: "custom", title: "Special task" });
    expect(task("43AA34BE686DADEE")).toMatchObject({ type: "checkmark", title: "Read the rules" });
  });

  it("reads rewards, with reward tables by id and name", () => {
    expect(quest("6214530BEC461C9D").rewards).toEqual([
      { id: "5F367E93A8CEE124", type: "item", item: "cobblemon:exp_candy_s", count: 3 },
      { id: "00B002C6BBB99FBB", type: "item", item: "cobblemon:rare_candy", count: 1 },
    ]);
    expect(quest("4E943465A0F727A9").rewards).toEqual([
      {
        id: "1A2B3C4D5E6F7081",
        type: "random",
        table: "06C4634E81851A6C",
        tableTitle: "Reward: Common",
      },
    ]);
    expect(quest("270BEFADE842144B").rewards).toEqual([
      { id: "3852F9C64EBB3C45", type: "xp_levels", levels: 1 },
    ]);
    expect(quest("5825892699A8DCB7").rewards[0]).toMatchObject({ item: "aether:book_of_lore" });
  });

  it("reads flags and dependency rules", () => {
    expect(quest("22FCEAECFBC734DD").optional).toBe(true);
    expect(quest("7B758074DB4BD138").hidden).toBe("invisible");
    expect(quest("127807B986E056C0").hidden).toBe("until-deps-visible");
    expect(quest("290BC3C90F2A2C40").requirement).toBe("one_completed");
    expect(quest("6B772FA03562537A")).toMatchObject({
      minRequired: 1,
      requirement: "all_completed",
    });
    // A dependency across chapters.
    expect(quest("5825892699A8DCB7").dependencies).toEqual(["270BEFADE842144B"]);
  });

  it("takes a dependency on a task as one on its quest", () => {
    expect(quest("6B772FA03562537A").dependencies).toEqual([
      "290BC3C90F2A2C40",
      "270BEFADE842144B",
    ]);
    expect(quest("6B772FA03562537A").taskDependencies).toEqual(["08AC2537F326D9C8"]);
  });

  it("reports what it cannot place rather than failing", () => {
    const files = readQuestBookFiles(FIXTURE);
    const broken = parseQuestBook({
      ...files,
      chapters: [
        ...files.chapters.map((c) =>
          c.file === "aether"
            ? { ...c, text: c.text.replaceAll('"5825892699A8DCB7"]', '"0123456789ABCDEF"]') }
            : c,
        ),
        { file: "bad", text: "{ id: " },
        {
          file: "odd",
          text: '{ id: "00000000000000AA", mystery: 1b, quests: [{ id: "00000000000000AB", tasks: [{ id: "00000000000000AC", type: "mymod:dance" , steps: 3 }] }] }',
        },
      ],
    });
    expect(broken.report.unresolved).toEqual([
      "3677156DC4D715D0 -> 0123456789ABCDEF",
      "127807B986E056C0 -> 0123456789ABCDEF",
    ]);
    expect(broken.report.problems).toEqual([expect.stringMatching(/^bad: Expected a value/)]);
    expect(broken.report.unknownTaskTypes).toEqual(["mymod:dance"]);
    expect(broken.report.unknownFields).toEqual({ "chapter.mystery": 1, "task.steps": 1 });
    const dance = broken.quests.find((q) => q.id === "00000000000000AB")!.tasks[0]!;
    expect(dance).toMatchObject({ type: "mymod:dance", title: "Dance", data: { steps: 3 } });
  });

  it("refuses nothing in a loop, and orders it anyway", () => {
    const q = (id: string, deps: string[], y: number) =>
      ({ id, dependencies: deps, x: 0, y }) as unknown as Quest;
    const problems: string[] = [];
    expect(dependencyOrder([q("A", ["B"], 1), q("B", ["A"], 0)], problems)).toHaveLength(2);
    expect(problems).toHaveLength(1);
  });
});

describe("reading from disk", () => {
  it("finds the book from the quests folder or the pack folder", () => {
    expect(questsDir(FIXTURE)).toBe(FIXTURE);
    expect(() => questsDir(fileURLToPath(new URL(".", import.meta.url)))).toThrow(/No FTB Quests/);
    expect(packVersionNear(FIXTURE)).toBeUndefined();
  });
});

// A real pack's quest book, when one is at hand: ATMONS_QUESTS=<pack or quests folder> pnpm test
const real = process.env.ATMONS_QUESTS;
describe.skipIf(!real || !existsSync(real))("a real quest book", () => {
  it("parses every chapter with nothing unresolved or unknown", () => {
    const b = parseQuestBook(readQuestBookFiles(real!));
    console.log(JSON.stringify({ ...b.report, unresolved: b.report.unresolved.length }));
    expect(b.report.chapters).toBeGreaterThan(0);
    expect(b.report.problems).toEqual([]);
    expect(b.report.unresolved).toEqual([]);
    expect(b.report.unknownTaskTypes).toEqual([]);
    expect(b.report.unknownFields).toEqual({});
    expect(new Set(b.quests.map((q) => q.id)).size).toBe(b.quests.length);
    for (const c of b.chapters) expect(new Set(c.quests).size).toBe(c.quests.length);
  });
});
