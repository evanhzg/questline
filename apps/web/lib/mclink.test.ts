import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { importQuestBook, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { createDevice } from "./account";
import { atmonsDone, atmonsBook } from "./atmons";
import {
  CODE_LENGTH,
  createLinkCode,
  linkInput,
  linkedAccount,
  listLinks,
  makeCode,
  redeemLinkCode,
  unlink,
} from "./mclink";
import {
  askAnswer,
  chapterOrder,
  commandInput,
  depsMet,
  markStep,
  MAX_OPEN_ASKS,
  nextInChapter,
  nextStep,
  queueAsk,
  rankWhere,
  whereItem,
} from "./mcquest";
import {
  eventsInput,
  progressInput,
  recordLinkedProgress,
  recordMinecraftEvents,
} from "./minecraft";

const fixture = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);
const UUID_A = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
const UUID_B = "11111111-2222-4333-8444-555555555555";
const UUID_X = "99999999-2222-4333-8444-555555555555";

describe("Questline Link inputs", () => {
  it("makes codes of the safe alphabet", () => {
    const code = makeCode();
    expect(code).toHaveLength(CODE_LENGTH);
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]+$/);
    expect(makeCode(() => 0)).toBe("22222222");
  });

  it("reads a typed code and a player, nothing else", () => {
    const ok = linkInput.safeParse({
      code: " abcd2345 ",
      player: { uuid: UUID_A.toUpperCase(), name: "Steve" },
    });
    expect(ok.success && ok.data).toEqual({
      code: "ABCD2345",
      player: { uuid: UUID_A, name: "Steve" },
    });
    expect(linkInput.safeParse({ code: "ABC", player: { uuid: UUID_A, name: "S" } }).success).toBe(
      false,
    );
    expect(
      linkInput.safeParse({ code: "ABCD2345", player: { uuid: "nope", name: "S" } }).success,
    ).toBe(false);
    expect(
      linkInput.safeParse({
        code: "ABCD2345",
        player: { uuid: UUID_A, name: "S" },
        accountId: "x",
      }).success,
    ).toBe(false);
  });

  it("takes the five commands with their own fields", () => {
    expect(commandInput.safeParse({ command: "next", player: UUID_A }).success).toBe(true);
    expect(
      commandInput.safeParse({ command: "done", player: UUID_A, quest: "270befade842144b" }),
    ).toMatchObject({ success: true, data: { quest: "270BEFADE842144B" } });
    expect(
      commandInput.safeParse({ command: "where", player: UUID_A, item: "minecraft:diamond" })
        .success,
    ).toBe(true);
    expect(
      commandInput.safeParse({ command: "where", player: UUID_A, item: "Diamond" }).success,
    ).toBe(false);
    expect(commandInput.safeParse({ command: "ask", player: UUID_A, question: "  " }).success).toBe(
      false,
    );
    expect(
      commandInput.safeParse({ command: "ask", player: UUID_A, question: "Où ?" }),
    ).toMatchObject({ success: true, data: { lang: "en" } });
    expect(
      commandInput.safeParse({ command: "ask", player: UUID_A, question: "Où ?", lang: "de" })
        .success,
    ).toBe(false);
    expect(commandInput.safeParse({ command: "export", player: UUID_A }).success).toBe(false);
  });

  it("takes players on a progress report, and advancements", () => {
    expect(
      progressInput.safeParse({ team: "t", done: [], players: [UUID_A.toUpperCase()] }),
    ).toMatchObject({ success: true, data: { players: [UUID_A] } });
    expect(progressInput.safeParse({ team: "t", done: [], players: ["x"] }).success).toBe(false);
    const at = "2026-12-10T10:00:00.123Z";
    expect(
      eventsInput.safeParse({
        events: [{ player: UUID_A, type: "advancement", id: "minecraft:story/root", at }],
      }).success,
    ).toBe(true);
    expect(eventsInput.safeParse({ events: [] }).success).toBe(false);
    expect(
      eventsInput.safeParse({
        events: [{ player: UUID_A, type: "kill", id: "minecraft:zombie", at }],
      }).success,
    ).toBe(false);
  });
});

describe("the next quest", () => {
  const q = (dependencies: string[], o: Record<string, unknown> = {}) => ({
    dependencies,
    requirement: "all_completed" as const,
    title: "Q",
    tasks: [],
    ...o,
  });

  it("waits on all dependencies, one of them, or the pack's minimum", () => {
    expect(depsMet(q([]), new Set())).toBe(true);
    expect(depsMet(q(["A", "B"]), new Set(["A"]))).toBe(false);
    expect(depsMet(q(["A", "B"]), new Set(["A", "B"]))).toBe(true);
    expect(depsMet(q(["A", "B"], { requirement: "one_completed" }), new Set(["B"]))).toBe(true);
    expect(depsMet(q(["A", "B", "C"], { minRequired: 2 }), new Set(["A", "C"]))).toBe(true);
    expect(depsMet(q(["A", "B", "C"], { minRequired: 2 }), new Set(["A"]))).toBe(false);
  });

  it("is the chapter's first open required quest, never an optional or secret one", () => {
    const chapter = {
      id: "C",
      file: "c",
      title: "C",
      group: "",
      order: 0,
      quests: ["A", "O", "S", "B", "D"],
      links: [],
      optional: ["O"],
    };
    const quests = new Map([
      ["A", q([])],
      ["O", q([])],
      ["S", q([], { hidden: "invisible" })],
      ["B", q(["A"])],
      ["D", q([])],
    ]);
    expect(nextInChapter(chapter, quests, new Set(), new Set())).toBe("A");
    expect(nextInChapter(chapter, quests, new Set(), new Set(["A"]))).toBe("D");
    expect(nextInChapter(chapter, quests, new Set(["A"]), new Set())).toBe("B");
    expect(nextInChapter(chapter, quests, new Set(["A", "B", "D"]), new Set())).toBeNull();
  });

  it("goes through the chapters in no group first, then group by group", () => {
    const c = (id: string, group: string) => ({
      id,
      group,
      file: id,
      title: id,
      order: 0,
      quests: [],
      links: [],
      optional: [],
    });
    const order = chapterOrder({
      groups: [
        { id: "g2", title: "2" },
        { id: "g1", title: "1" },
      ],
      chapters: [c("a", "g1"), c("b", "g2"), c("c", ""), c("d", "g1")],
    });
    expect(order.map((x) => x.id)).toEqual(["c", "b", "a", "d"]);
  });

  it("lists open quests before done ones, tasks before rewards", () => {
    const h = (quest: string, as: "task" | "reward", done: boolean) => ({
      quest,
      title: quest,
      chapter: "",
      as,
      done,
    });
    expect(
      rankWhere([h("1", "reward", true), h("2", "reward", false), h("3", "task", false)]).map(
        (x) => x.quest,
      ),
    ).toEqual(["3", "2", "1"]);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("Questline Link against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  let serverA: { id: string };
  let serverB: { id: string };
  const tag = `mcl-${Date.now()}`;
  const game = { key: `atmons-link-${tag}`, name: "All the Mons (link test)" };
  const book = parseQuestBook(readQuestBookFiles(fixture));

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await importQuestBook(admin, book, "1.0.0", game);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    serverA = (await createDevice(db, a, "A's server", "MINECRAFT_SERVER")).device;
    serverB = (await createDevice(db, b, "B's server", "MINECRAFT_SERVER")).device;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.minecraftLink.deleteMany({ where: { accountId: id } });
      await admin.linkCode.deleteMany({ where: { accountId: id } });
      await admin.event.deleteMany({ where: { accountId: id } });
      await admin.aiRun.deleteMany({ where: { accountId: id } });
      await admin.progress.deleteMany({ where: { accountId: id } });
      await admin.device.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await admin.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await admin.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("links a player with a code once, on one server", async () => {
    const { code } = await createLinkCode(db, a);
    const player = { uuid: UUID_A, name: "Alex" };
    expect(await redeemLinkCode(db, serverA.id, { code, player })).toBe(true);
    // Used: a second try fails.
    expect(await redeemLinkCode(db, serverA.id, { code, player })).toBe(false);
    expect(await redeemLinkCode(db, serverA.id, { code: "ZZZZZZZZ", player })).toBe(false);
    expect(await linkedAccount(db, serverA.id, UUID_A)).toBe(a);
    // Another server does not see the link.
    expect(await linkedAccount(db, serverB.id, UUID_A)).toBeNull();
    // Expired codes fail.
    const old = await createLinkCode(db, a, new Date(Date.now() - 3_600_000));
    expect(await redeemLinkCode(db, serverA.id, { code: old.code, player })).toBe(false);
    // Linking again with B's code moves the player to B on that server.
    const fromB = await createLinkCode(db, b);
    expect(await redeemLinkCode(db, serverA.id, { code: fromB.code, player })).toBe(true);
    expect(await linkedAccount(db, serverA.id, UUID_A)).toBe(b);
    expect(await listLinks(db, a)).toEqual([]);
    const [link] = await listLinks(db, b);
    expect(link).toMatchObject({ playerName: "Alex", playerUuid: UUID_A });
    // A cannot remove B's link; B can.
    expect(await unlink(db, a, link!.id)).toBe(false);
    expect(await unlink(db, b, link!.id)).toBe(true);
    expect(await linkedAccount(db, serverA.id, UUID_A)).toBeNull();
    // Back to A for the rest.
    const again = await createLinkCode(db, a);
    expect(await redeemLinkCode(db, serverA.id, { code: again.code, player })).toBe(true);
  });

  it("marks a team's quests only on the accounts its players linked", async () => {
    const pack = (await atmonsBook(db, game.key))!.pack.id;
    const r = await recordLinkedProgress(
      db,
      serverA,
      { team: "t", done: ["270BEFADE842144B"], players: [UUID_A, UUID_X] },
      game.key,
    );
    expect(r).toMatchObject({ linked: 1, unlinked: 1 });
    expect(r!.results.map((x) => x.accountId)).toEqual([a]);
    expect(await atmonsDone(db, a, pack)).toEqual(["270BEFADE842144B"]);
    expect(await atmonsDone(db, b, pack)).toEqual([]);
  });

  it("answers next, done and skip in the book's order", async () => {
    expect((await nextStep(db, b, game.key))!.step?.quest).toBe("2B9F7A1C0E4D5F60");
    const n = await nextStep(db, a, game.key);
    expect(n!.step).toMatchObject({
      quest: "2B9F7A1C0E4D5F60",
      chapter: { title: "Welcome" },
    });
    expect(n!.book.done).toBe(1);
    // Skip the rules: Getting Started's next open quest shows (its first is done).
    const s = await markStep(db, a, "skip", undefined, game.key);
    expect(s!.changed?.quest).toBe("2B9F7A1C0E4D5F60");
    expect(s!.step?.quest).toBe("012A8C905608C86E");
    // Done on the quest shown.
    const d = await markStep(db, a, "done", "012A8C905608C86E", game.key);
    expect(d!.changed?.quest).toBe("012A8C905608C86E");
    expect(d!.step?.quest).toBe("4E943465A0F727A9");
    expect(d!.book.done).toBe(2);
    // A quest already done is not set aside.
    const again = await markStep(db, a, "skip", "012A8C905608C86E", game.key);
    expect(again!.changed).toBeNull();
    expect(await nextStep(db, a, `${game.key}-none`)).toBeNull();
  });

  it("finds where an item comes up", async () => {
    const glow = await whereItem(db, a, "minecraft:glowstone", game.key);
    expect(glow!.quests).toEqual([
      expect.objectContaining({ quest: "3677156DC4D715D0", as: "task", chapter: "The Aether" }),
    ]);
    const candy = await whereItem(db, a, "cobblemon:rare_candy", game.key);
    expect(candy!.quests).toEqual([
      expect.objectContaining({ quest: "6214530BEC461C9D", as: "reward", done: false }),
    ]);
    expect((await whereItem(db, a, "minecraft:bedrock", game.key))!.quests).toEqual([]);
  });

  it("queues questions for the runner, a few at a time", async () => {
    const run = await queueAsk(db, a, "Where is the Aether portal?", "en", null);
    expect(run).toBeTruthy();
    expect(await askAnswer(db, a, run!)).toEqual({ state: "waiting" });
    expect(await askAnswer(db, b, run!)).toBeNull();
    for (let i = 1; i < MAX_OPEN_ASKS; i++) await queueAsk(db, a, `Q${i}`, "fr", null);
    expect(await queueAsk(db, a, "One more", "en", null)).toBeNull();
    await admin.aiRun.update({
      where: { id: run! },
      data: { outcome: "OK", result: { answer: "Build it from glowstone.", note: "" } },
    });
    expect(await askAnswer(db, a, run!)).toEqual({
      state: "done",
      answer: "Build it from glowstone.",
    });
  });

  it("keeps advancements once, for linked players only", async () => {
    const at = new Date().toISOString();
    const input = {
      events: [
        { player: UUID_A, type: "advancement" as const, id: "minecraft:story/root", at },
        { player: UUID_X, type: "advancement" as const, id: "minecraft:story/root", at },
      ],
    };
    const device = { id: serverA.id, accountId: a };
    expect(await recordMinecraftEvents(db, device, input)).toEqual({ recorded: 1, unlinked: 1 });
    expect(await recordMinecraftEvents(db, device, input)).toEqual({ recorded: 0, unlinked: 1 });
    expect(await admin.event.count({ where: { accountId: a, type: "mc.advancement" } })).toBe(1);
  });
});
