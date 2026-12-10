import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import { importQuestBook, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { importItems } from "@questline/minecraft/builds-store";
import { ItemIndexBuilder } from "@questline/minecraft/items";
import { applyExports, completeExport } from "./recipes";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("recipe export in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the shared tables, as packDb does in the runner
  const tag = `rx-${Date.now()}`;
  const game = { key: `atmons-rx-${tag}`, name: "All the Mons (recipe export test)" };
  let accountId = "";
  let packId = "";

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    accountId = (
      await admin.account.create({ data: { steamId: tag, displayName: "O", isOwner: true } })
    ).id;
    const book = parseQuestBook(readQuestBookFiles(FIXTURE));
    packId = (await importQuestBook(admin, book, "1.0.0", game)).packId;
    const b = new ItemIndexBuilder();
    for (const i of ["mod:frame", "mod:removed", "mod:machine"]) b.addItem(i);
    for (const [path, output] of [
      ["data/mod/recipe/frame.json", "mod:frame"],
      ["data/mod/recipe/removed.json", "mod:removed"],
      ["data/mod/recipe/machine.json", "mod:machine"],
    ] as const)
      b.addRecipe(path, {
        output,
        recipe: {
          type: "minecraft:crafting_shaped",
          count: 1,
          ingredients: [{ item: "minecraft:stone", count: 8 }],
        },
      });
    b.markScripted([`event.remove({ output: 'mod:frame' })`]);
    await importItems(admin, packId, b.build());
  });

  afterAll(async () => {
    await admin.recipeExport.deleteMany({ where: { accountId } });
    await admin.packRecipe.deleteMany({ where: { packId } });
    await admin.packTag.deleteMany({ where: { packId } });
    await admin.packItem.deleteMany({ where: { packId } });
    await admin.packBuild.deleteMany({ where: { packId } });
    await admin.edge.deleteMany({ where: { from: { packId } } });
    await admin.node.deleteMany({ where: { packId } });
    await admin.knowledgePack.deleteMany({ where: { id: packId } });
    await admin.game.deleteMany({ where: { key: game.key } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  const put = (exportId: string, part: number, parts: number, data: object) =>
    asAccount(db, accountId, (tx) =>
      tx.recipeExport.create({
        data: { accountId, exportId, fingerprint: "c".repeat(64), part, parts, data },
      }),
    );

  it("waits for every part, then writes the server's recipes as the pack's", async () => {
    await put("old-export-1", 0, 3, { recipes: [], tags: [] });
    await put("export-0002", 1, 2, {
      recipes: [],
      tags: [{ tag: "c:plates/iron", items: ["mod:plate_a", "mod:plate_b"] }],
    });
    expect(await completeExport(db, accountId)).toBeNull();
    expect(await applyExports(db, admin, accountId, () => {}, game.key)).toBeNull();

    await put("export-0002", 0, 2, {
      recipes: [
        {
          id: "kubejs:frame",
          type: "minecraft:crafting_shaped",
          output: "mod:frame",
          count: 2,
          ingredients: [{ items: ["mod:plate_a", "mod:plate_b"], count: 4 }],
        },
        {
          id: "mod:machine",
          type: "mod:assembling",
          output: "mod:machine",
          count: 1,
          ingredients: [],
        },
        {
          id: "mod:new_thing",
          type: "minecraft:crafting_shapeless",
          output: "mod:new_thing",
          count: 1,
          ingredients: [{ items: ["minecraft:stick"], count: 1 }],
        },
      ],
      tags: [],
    });
    expect(await completeExport(db, accountId)).toBe("export-0002");
    const logs: string[] = [];
    const r = await applyExports(db, admin, accountId, (m) => logs.push(m), game.key);
    expect(r).toMatchObject({ recipes: 3, tags: 1, items: 2, dropped: 1, builds: 0 });
    expect(logs[0]).toContain("3 recipes");

    const item = async (i: string) =>
      admin.packItem.findUniqueOrThrow({ where: { packId_item: { packId, item: i } } });
    // A scripted item now shows the recipe the server loads, with the tag that holds its inputs.
    const frame = await item("mod:frame");
    expect(frame.scripted).toBe(false);
    expect(frame.recipe).toEqual({
      type: "minecraft:crafting_shaped",
      count: 2,
      ingredients: [{ tag: "c:plates/iron", count: 4 }],
      source: "export",
    });
    // Made by a machine that lists no inputs: the files' recipe stays.
    expect((await item("mod:machine")).recipe).toMatchObject({ ingredients: [{ count: 8 }] });
    // Not made by any recipe the server loads.
    expect((await item("mod:removed")).recipe).toBeNull();
    expect((await item("mod:new_thing")).recipe).toMatchObject({ source: "export" });
    expect(await admin.packRecipe.count({ where: { packId } })).toBe(3);

    // The parts are emptied and the older export is gone; nothing more is due.
    const left = await asAccount(db, accountId, (tx) =>
      tx.recipeExport.findMany({ where: { accountId } }),
    );
    expect(left.map((x) => x.exportId).sort()).toEqual(["export-0002", "export-0002"]);
    expect(left.every((x) => x.appliedAt && JSON.stringify(x.data) === "{}")).toBe(true);
    expect(await applyExports(db, admin, accountId, () => {}, game.key)).toBeNull();
  });

  it("keeps the shared recipes read-only for the app role", async () => {
    if (!process.env.APP_DATABASE_URL) return;
    await expect(
      db.packRecipe.create({
        data: { packId, recipe: "x:y", type: "x:t", output: "x:o", count: 1, ingredients: [] },
      }),
    ).rejects.toThrow();
  });
});
