import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { readJson } from "./api";
import { createDevice } from "./account";
import { createLinkCode, redeemLinkCode } from "./mclink";
import {
  dimensionName,
  exportPartInput,
  mayExport,
  milestonesOf,
  recordExportPart,
  recordSituation,
  situationData,
  situationInput,
  situationViews,
} from "./situation";

const UUID_A = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
const UUID_X = "99999999-2222-4333-8444-555555555555";

const report = {
  player: UUID_A.toUpperCase(),
  name: "Alex",
  inventory: [
    { item: "minecraft:diamond", count: 5 },
    { item: "minecraft:diamond", count: 2 },
    { item: "minecraft:stick", count: 3 },
  ],
  dimension: { id: "minecraft:the_nether", chunkX: -4, chunkZ: 12 },
  pokedex: [
    { species: "cobblemon:pikachu", state: "caught" },
    { species: "cobblemon:eevee", state: "seen" },
  ],
  recipes: ["minecraft:torch", "minecraft:chest", "minecraft:torch"],
};

describe("a player's situation from Questline Link", () => {
  it("takes what the mod sends and nothing else", () => {
    const ok = situationInput.safeParse(report);
    expect(ok.success && ok.data.player).toBe(UUID_A);
    expect(situationInput.safeParse({ ...report, position: { x: 1 } }).success).toBe(false);
    expect(situationInput.safeParse({ ...report, recipes: ["Not An Id"] }).success).toBe(false);
    expect(
      situationInput.safeParse({ ...report, pokedex: [{ species: "a:b", state: "owned" }] })
        .success,
    ).toBe(false);
    expect(situationInput.safeParse({ ...report, off: ["inventory", "health"] }).success).toBe(
      false,
    );
  });

  it("replaces each kind sent and clears each kind turned off", () => {
    const now = new Date("2026-12-10T10:00:00Z");
    const d = situationData(situationInput.parse(report), now);
    expect(d).toMatchObject({
      playerName: "Alex",
      inventory: { "minecraft:diamond": 7, "minecraft:stick": 3 },
      dimension: "minecraft:the_nether",
      chunkX: -4,
      chunkZ: 12,
      pokedex: { "cobblemon:pikachu": "caught", "cobblemon:eevee": "seen" },
      recipes: ["minecraft:chest", "minecraft:torch"],
      recipesAt: now,
    });
    const off = situationData(
      situationInput.parse({ player: UUID_A, name: "Alex", off: ["dimension", "pokedex"] }),
      now,
    );
    expect(off).toEqual({
      playerName: "Alex",
      dimension: null,
      chunkX: null,
      chunkZ: null,
      dimensionAt: null,
      pokedex: null,
      pokedexAt: null,
    });
  });

  it("names dimensions and counts advancements per mod", () => {
    expect(dimensionName("minecraft:the_nether")).toBe("The Nether");
    expect(dimensionName("aether:the_aether")).toBe("The Aether (aether)");
    expect(
      milestonesOf([
        "mekanism:root",
        "minecraft:story/root",
        "mekanism:steel",
        "ae2:main/controller",
      ]),
    ).toEqual([
      { mod: "mekanism", count: 2 },
      { mod: "ae2", count: 1 },
      { mod: "minecraft", count: 1 },
    ]);
  });

  it("reads a gzip body", async () => {
    const body = gzipSync(Buffer.from(JSON.stringify({ a: 1 })));
    const req = new Request("http://x/", {
      method: "POST",
      headers: { "content-encoding": "gzip", "content-type": "application/json" },
      body,
    });
    expect(await readJson(req)).toEqual({ a: 1 });
    expect(await readJson(new Request("http://x/", { method: "POST", body: '{"b":2}' }))).toEqual({
      b: 2,
    });
  });

  it("takes an export part as the mod builds it", () => {
    const p = {
      exportId: "abcdef0123456789",
      fingerprint: "a".repeat(64),
      part: 0,
      parts: 2,
      recipes: [
        {
          id: "pack:r0",
          type: "minecraft:crafting_shaped",
          output: "minecraft:torch",
          count: 4,
          ingredients: [
            { items: ["minecraft:coal"], count: 1 },
            { items: ["minecraft:stick"], tag: "c:rods/wooden", count: 1 },
          ],
        },
      ],
      tags: [{ tag: "c:rods/wooden", items: ["minecraft:stick"] }],
    };
    expect(exportPartInput.safeParse(p).success).toBe(true);
    expect(exportPartInput.safeParse({ ...p, part: 2 }).success).toBe(false);
    expect(exportPartInput.safeParse({ ...p, fingerprint: "nothex" }).success).toBe(false);
  });
});

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("situation in the database", () => {
  let db: Db;
  let admin: Db;
  const tag = `sit-${Date.now()}`;
  let a = "";
  let b = "";
  let server = { id: "", accountId: "" };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    const d = (await createDevice(db, a, "A's server", "MINECRAFT_SERVER")).device;
    server = { id: d.id, accountId: a };
    const { code } = await createLinkCode(db, a);
    await redeemLinkCode(db, server.id, { code, player: { uuid: UUID_A, name: "Alex" } });
  });

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.minecraftSituation.deleteMany({ where: { accountId: id } });
      await admin.recipeExport.deleteMany({ where: { accountId: id } });
      await admin.minecraftLink.deleteMany({ where: { accountId: id } });
      await admin.event.deleteMany({ where: { accountId: id } });
      await admin.device.deleteMany({ where: { accountId: id } });
      await admin.linkCode.deleteMany({ where: { accountId: id } });
      await admin.account.deleteMany({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("keeps a linked player's report on their account only", async () => {
    expect(await recordSituation(db, server, situationInput.parse(report))).toEqual({
      accountId: a,
    });
    expect(
      await recordSituation(db, server, situationInput.parse({ ...report, player: UUID_X })),
    ).toBeNull();
    await recordSituation(
      db,
      server,
      situationInput.parse({ player: UUID_A, name: "Alex", off: ["recipes"] }),
    );
    const views = await situationViews(db, a);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      name: "Alex",
      place: { dimension: "minecraft:the_nether", chunkX: -4, chunkZ: 12 },
      inventory: { distinct: 2, total: 10 },
      pokedex: { seen: 2, caught: 1 },
      recipes: null,
    });
    expect(views[0]!.inventory!.top[0]).toMatchObject({ item: "minecraft:diamond", count: 7 });
    expect(await situationViews(db, b)).toEqual([]);
  });

  it("counts the parts of an export as they arrive", async () => {
    const p = exportPartInput.parse({
      exportId: `${tag}-export`.replace(/[^A-Za-z0-9_-]/g, ""),
      fingerprint: "b".repeat(64),
      part: 1,
      parts: 2,
      recipes: [],
      tags: [],
    });
    expect(await recordExportPart(db, server, p)).toEqual({
      received: 1,
      parts: 2,
      complete: false,
    });
    expect(await recordExportPart(db, server, p)).toEqual({
      received: 1,
      parts: 2,
      complete: false,
    });
    expect(await recordExportPart(db, server, { ...p, part: 0 })).toEqual({
      received: 2,
      parts: 2,
      complete: true,
    });
    expect(await admin.recipeExport.count({ where: { accountId: b } })).toBe(0);
  });

  it("takes recipe exports from the owner's servers only", async () => {
    expect(await mayExport(db, a)).toBe(false);
    await admin.account.update({ where: { id: a }, data: { isOwner: true } });
    expect(await mayExport(db, a)).toBe(true);
    await admin.account.update({ where: { id: a }, data: { isOwner: false } });
  });
});
