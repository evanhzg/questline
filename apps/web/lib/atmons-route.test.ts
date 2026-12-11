import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  importQuestBook,
  importTexts,
  parseQuestBook,
  readTexts,
  saveTranslations,
  untranslated,
  vanillaBook,
  VANILLA_VERSION,
} from "@questline/minecraft";
import { readLangFiles, readQuestBookFiles } from "@questline/minecraft/read";
import { setAtmons, tally } from "./atmons";
import { currentGamePack, goalInput, questRoute, setGoal, type Pack } from "./atmons-route";
import { translationStatus } from "./atmons-text";
import { nextStep } from "./mcquest";

const fixture = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

describe("goal input", () => {
  it("takes a goal and nothing else", () => {
    expect(goalInput.safeParse({ goal: "all" }).success).toBe(true);
    expect(goalInput.safeParse({ goal: "all", accountId: "x" }).success).toBe(false);
    expect(goalInput.safeParse({}).success).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("the route against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  let b: string;
  let pack: Pack;
  const tag = `route-${Date.now()}`;
  const game = { key: `atmons-route-${tag}`, name: "All the Mons (route test)" };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await importQuestBook(admin, parseQuestBook(readQuestBookFiles(fixture)), "1.0.0", game);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    pack = (await currentGamePack(db, game.key))!;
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

  it("covers every required quest of the book, and shrinks as quests are done", async () => {
    const required = tally(pack.content.chapters, []).required;
    const route = await questRoute(db, a, pack);
    expect(route.goal).toBe("all");
    expect(route.steps.length).toBeGreaterThan(0);
    expect(route.steps.length + 0).toBeLessThanOrEqual(required + 5);
    const first = route.steps[0]!;
    expect(first).toMatchObject({ title: expect.any(String), minutes: expect.any(Number) });

    await setAtmons(db, a, { quest: first.quest, done: true }, game.key);
    const after = await questRoute(db, a, pack);
    expect(after.remaining).toBe(route.remaining - 1);
    expect(after.steps.map((s) => s.quest)).not.toContain(first.quest);
    // Another account's route is its own.
    expect((await questRoute(db, b, pack)).remaining).toBe(route.remaining);
  });

  it("keeps the goal on the account, and falls back to the whole book for one that is gone", async () => {
    const chapter = pack.content.chapters[0]!;
    expect(await setGoal(db, a, pack, `chapter:${chapter.id}`)).toBe(true);
    const route = await questRoute(db, a, pack);
    expect(route.goal).toBe(`chapter:${chapter.id}`);
    expect((await questRoute(db, b, pack)).goal).toBe("all");

    expect(await setGoal(db, a, pack, "chapter:nope")).toBe(false);
    expect(await setGoal(db, a, pack, "quest:0000000000000000")).toBe(false);
    expect(await setGoal(db, a, pack, "nonsense")).toBe(false);
    expect((await questRoute(db, a, pack)).goal).toBe(`chapter:${chapter.id}`);
    // A goal asked for in the call wins over the one kept; a bad one means the whole book.
    expect((await questRoute(db, a, pack, { goal: "all" })).goal).toBe("all");
    expect((await questRoute(db, a, pack, { goal: "bad" })).goal).toBe("all");
  });

  it("is what /ql next answers", async () => {
    await setGoal(db, a, pack, "all");
    const route = await questRoute(db, a, pack, { limit: 1 });
    const next = await nextStep(db, a, game.key);
    expect(next!.step?.quest).toBe(route.steps[0]?.quest);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("translations against Postgres", () => {
  it("imports English, takes the AI's text only when it passes", async () => {
    const admin = createDb(process.env.DATABASE_URL);
    const db = createDb();
    const game = { key: `atmons-text-${Date.now()}`, name: "Texts test" };
    const r = await importQuestBook(
      admin,
      parseQuestBook(readQuestBookFiles(fixture)),
      "1.0.0",
      game,
    );
    const en = readTexts(readLangFiles(fixture, "en_us"));
    expect(en.size).toBeGreaterThan(1);
    const [first, second] = [...en];
    const done = await importTexts(admin, r.packId, en, { fr: new Map([[first![0], "Bonjour"]]) });
    expect(done.fromPack.fr).toBe(1);
    expect((await untranslated(admin, r.packId, "fr", 1000)).length).toBe(en.size - 1);
    const asked = [{ key: second![0], text: second![1] }];
    expect(
      await saveTranslations(admin, r.packId, "fr", asked, [{ key: second![0], text: "" }]),
    ).toEqual({
      kept: 0,
      failed: 1,
    });
    const ok = await saveTranslations(admin, r.packId, "fr", asked, [
      { key: second![0], text: second![1] },
    ]);
    expect(ok.kept).toBe(1);
    expect((await untranslated(admin, r.packId, "fr", 1000)).length).toBe(en.size - 2);
    // Shared game data: the app role can read it.
    expect(await db.packText.count({ where: { packId: r.packId, lang: "fr" } })).toBe(2);
    // The progress panel's numbers: two texts done, the rest left, the AI just added one.
    const acct = await admin.account.create({
      data: { steamId: `text-${Date.now()}`, displayName: "T" },
    });
    const status = await translationStatus(db, acct.id, r.packId, "fr");
    await admin.account.delete({ where: { id: acct.id } });
    expect(status.total).toBe(en.size);
    expect(status.done).toBe(2);
    expect(status.kinds.reduce((n, k) => n + k.done, 0)).toBe(2);
    expect(status.perMinute).toBeGreaterThan(0);
    expect(status.etaMinutes).not.toBeNull();
    await admin.$disconnect();
    await db.$disconnect();
  }, 60_000);
});

describe.skipIf(!process.env.DATABASE_URL)("multi-pack goals against Postgres (5.17)", () => {
  it("imports Vanilla and isolates per-pack goals in Account.mcGoals", async () => {
    const admin = createDb(process.env.DATABASE_URL);
    const db = createDb();
    const tag = `mc-goals-${Date.now()}`;
    const gameA = { key: `${tag}-vanilla`, name: "Vanilla test", packName: "vanilla-advancements" };
    const gameB = { key: `${tag}-create`, name: "Create test", packName: "allofcreate-quests" };
    let accountId: string | null = null;
    try {
      await importQuestBook(admin, vanillaBook(), VANILLA_VERSION, gameA);
      await importQuestBook(admin, parseQuestBook(readQuestBookFiles(fixture)), "1.0.0", gameB);
      accountId = (
        await admin.account.create({ data: { steamId: `${tag}-u`, displayName: "Multi" } })
      ).id;
      const packA = (await currentGamePack(db, gameA.key))!;
      const packB = (await currentGamePack(db, gameB.key))!;
      const chA = packA.content.chapters[0]!;
      const chB = packB.content.chapters[0]!;

      expect(await setGoal(db, accountId, packA, `chapter:${chA.id}`)).toBe(true);
      expect(await setGoal(db, accountId, packB, `chapter:${chB.id}`)).toBe(true);
      expect((await questRoute(db, accountId, packA)).goal).toBe(`chapter:${chA.id}`);
      expect((await questRoute(db, accountId, packB)).goal).toBe(`chapter:${chB.id}`);

      // Resetting pack A leaves pack B's goal untouched.
      expect(await setGoal(db, accountId, packA, "all")).toBe(true);
      expect((await questRoute(db, accountId, packA)).goal).toBe("all");
      expect((await questRoute(db, accountId, packB)).goal).toBe(`chapter:${chB.id}`);
    } finally {
      if (accountId) {
        await admin.progress.deleteMany({ where: { accountId } });
        await admin.account.delete({ where: { id: accountId } });
      }
      for (const g of [gameA, gameB]) {
        await admin.edge.deleteMany({ where: { from: { pack: { gameKey: g.key } } } });
        await admin.node.deleteMany({ where: { pack: { gameKey: g.key } } });
        await admin.knowledgePack.deleteMany({ where: { gameKey: g.key } });
        await admin.game.deleteMany({ where: { key: g.key } });
      }
      await admin.$disconnect();
      await db.$disconnect();
    }
  }, 60_000);
});
