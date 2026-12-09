import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { importQuestBook, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { atmonsBook, atmonsDone, setAtmons } from "./atmons";
import { minecraftDevice, progressInput, recordQuestProgress } from "./minecraft";
import { createDevice } from "./account";

const fixture = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

describe("the save watcher's input", () => {
  it("takes a team and a list of ids, nothing else", () => {
    expect(progressInput.safeParse({ team: "t", done: ["270BEFADE842144B"] }).success).toBe(true);
    expect(progressInput.safeParse({ team: "t", done: ["nope"] }).success).toBe(false);
    expect(progressInput.safeParse({ team: "t", done: [], accountId: "x" }).success).toBe(false);
    expect(progressInput.safeParse({ done: [] }).success).toBe(false);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("the save watcher against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, to load the pack
  let a: string;
  let b: string;
  const tag = `mcw-${Date.now()}`;
  const game = { key: `atmons-watch-${tag}`, name: "All the Mons (watcher test)" };
  const book = parseQuestBook(readQuestBookFiles(fixture));
  const ids = book.quests.map((q) => q.id);

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await importQuestBook(admin, book, "1.0.0", game);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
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

  it("marks the reported quests done, counts the rest, and never undoes", async () => {
    const pack = (await atmonsBook(db, game.key))!.pack.id;
    const r = await recordQuestProgress(
      db,
      a,
      { team: "t", done: [ids[0]!, ids[1]!, "ABCDEF0123456789", ids[0]!.toLowerCase()] },
      game.key,
    );
    expect(r).toMatchObject({ marked: 2, unchanged: 0, unknown: 1 });
    expect((await atmonsDone(db, a, pack)).sort()).toEqual([ids[0]!, ids[1]!].sort());
    // The same report again changes nothing.
    expect(
      await recordQuestProgress(db, a, { team: "t", done: [ids[0]!, ids[1]!] }, game.key),
    ).toMatchObject({
      marked: 0,
      unchanged: 2,
    });
    // A quest unmarked by hand comes back when the game still says it is done; a hand mark is kept when the game is behind.
    await setAtmons(db, a, { quest: ids[0]!, done: false }, game.key);
    expect(
      await recordQuestProgress(db, a, { team: "t", done: [ids[0]!] }, game.key),
    ).toMatchObject({ marked: 1 });
    await setAtmons(db, a, { quest: ids[2]!, done: true }, game.key);
    await recordQuestProgress(db, a, { team: "t", done: [ids[0]!] }, game.key);
    expect(await atmonsDone(db, a, pack)).toContain(ids[2]!);
    // Another account is untouched.
    expect(await atmonsDone(db, b, pack)).toEqual([]);
    // No pack, no answer.
    expect(
      await recordQuestProgress(db, a, { team: "t", done: [ids[0]!] }, `${game.key}-none`),
    ).toBeNull();
  });

  it("takes a Minecraft server or desktop token, and nothing else", async () => {
    const server = await createDevice(db, a, "VPS", "MINECRAFT_SERVER");
    const desk = await createDevice(db, a, "PC");
    expect((await minecraftDevice(db, `Bearer ${server.token}`))?.accountId).toBe(a);
    expect((await minecraftDevice(db, `Bearer ${desk.token}`))?.accountId).toBe(a);
    expect(await minecraftDevice(db, "Bearer qld_nope")).toBeNull();
    expect(await minecraftDevice(db, null)).toBeNull();
  });
});
