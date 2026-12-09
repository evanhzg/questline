import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { importQuestBook, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { atmonsBook, atmonsChapter, atmonsDone, atmonsInput, setAtmons, tally } from "./atmons";

const fixture = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

describe("atmons input", () => {
  it("takes a quest id and done, nothing else", () => {
    expect(atmonsInput.safeParse({ quest: "270BEFADE842144B", done: true }).success).toBe(true);
    expect(atmonsInput.safeParse({ quest: "270befade842144b", done: true }).success).toBe(false);
    expect(atmonsInput.safeParse({ quest: "270BEFADE842144B" }).success).toBe(false);
    expect(
      atmonsInput.safeParse({ quest: "270BEFADE842144B", done: true, accountId: "x" }).success,
    ).toBe(false);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("the quest book against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, to load the pack
  let a: string;
  let b: string;
  const tag = `mons-${Date.now()}`;
  // Its own game key, so the real pack or another test's never becomes the current one here.
  const game = { key: `atmons-web-${tag}`, name: "All the Mons (web test)" };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await importQuestBook(admin, parseQuestBook(readQuestBookFiles(fixture)), "1.0.0", game);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.progress.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await admin.edge.deleteMany({ where: { from: { pack: { gameKey: game.key } } } });
    await admin.node.deleteMany({ where: { pack: { gameKey: game.key } } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("reads the chapters in the game's order", async () => {
    const book = (await atmonsBook(db, game.key))!;
    expect(book.pack.version).toBe("1.0.0");
    expect(book.chapters.map((c) => c.title)).toEqual(["Welcome", "Getting Started", "The Aether"]);
    expect(await atmonsBook(db, `${game.key}-none`)).toBeNull();
  });

  it("reads a chapter's quests in order, with the names of quests elsewhere", async () => {
    const book = (await atmonsBook(db, game.key))!;
    const ch = (await atmonsChapter(db, book, "24151251C8730F2E"))!;
    expect(ch.quests.map((q) => q.id)).toEqual(ch.chapter.quests);
    expect(ch.quests[0]).toMatchObject({ title: "The Aether", tasks: [{ type: "dimension" }] });
    expect(ch.outside).toEqual({
      "270BEFADE842144B": { title: "Welcome to Cobblemon", chapter: "31418B71DABE377A" },
    });
    expect(await atmonsChapter(db, book, "0000000000000000")).toBeNull();
  });

  it("marks quests done and not done, for the account only", async () => {
    const book = (await atmonsBook(db, game.key))!;
    const mark = (account: string, quest: string, done: boolean) =>
      setAtmons(db, account, { quest, done }, game.key);
    expect(await mark(a, "270BEFADE842144B", true)).toBeTruthy();
    expect(await mark(a, "22FCEAECFBC734DD", true)).toBeTruthy();
    expect(await mark(a, "4E943465A0F727A9", true)).toBeTruthy();
    expect(await mark(a, "4E943465A0F727A9", false)).toBeTruthy();
    expect(await mark(a, "0000000000000001", true)).toBeNull();
    expect(await atmonsDone(db, a, book.pack.id)).toEqual(["22FCEAECFBC734DD", "270BEFADE842144B"]);
    expect(await atmonsDone(db, b, book.pack.id)).toEqual([]);
    // The optional quest counts apart.
    expect(tally(book.chapters, await atmonsDone(db, a, book.pack.id))).toEqual({
      required: 11,
      done: 1,
      optionalDone: 1,
    });
  });
});
