import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import {
  carryStructures,
  loadStructure,
  structureKeys,
} from "@questline/minecraft/structures-store";
import { structuresTick } from "./structures";

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("builds in 3D in the runner", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the shared tables, as packDb does in the runner
  const tag = `st-${Date.now()}`;
  const game = { key: `atmons-st-${tag}`, name: "All the Mons (structures test)" };
  let accountId = "";
  const packs: string[] = [];

  const structure = (blocks: number[][]) => ({
    format: 1,
    size: [3, 3, 3],
    palette: [{ block: "minecraft:stone" }, { block: "minecraft:air" }],
    blocks,
  });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    accountId = (
      await admin.account.create({ data: { steamId: tag, displayName: "O", isOwner: true } })
    ).id;
    await admin.game.create({ data: { key: game.key, name: game.name } });
    for (const version of ["1.0.0", "1.1.0"]) {
      const p = await admin.knowledgePack.create({
        data: { gameKey: game.key, version, content: {} },
      });
      packs.push(p.id);
      await admin.packBuild.create({
        data: {
          packId: p.id,
          key: "stone-box",
          kind: "other",
          chapter: "c",
          step: "s",
          content: {},
        },
      });
    }
  });

  afterAll(async () => {
    await admin.structureUpload.deleteMany({ where: { accountId } });
    await admin.packStructure.deleteMany({ where: { packId: { in: packs } } });
    await admin.packBuild.deleteMany({ where: { packId: { in: packs } } });
    await admin.knowledgePack.deleteMany({ where: { id: { in: packs } } });
    await admin.game.deleteMany({ where: { key: game.key } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  const upload = (buildKey: string, content: object, packId = packs[0]!) =>
    asAccount(db, accountId, (tx) =>
      tx.structureUpload.create({
        data: { accountId, packId, buildKey, source: "upload", label: "box.nbt", content },
      }),
    );

  it("publishes the owner's upload, checked, and turns down what does not fit", async () => {
    const first = await upload("stone-box", structure([[0, 0, 0, 0]]));
    const good = await upload(
      "stone-box",
      structure([
        [1, 0, 1, 0],
        [1, 1, 1, 0],
        [2, 2, 2, 1],
      ]),
    );
    const unknown = await upload("no-such-build", structure([[0, 0, 0, 0]]));
    const broken = await upload("stone-box", { ...structure([[5, 0, 0, 0]]) });
    const logs: string[] = [];
    expect(await structuresTick(db, admin, accountId, (m) => logs.push(m))).toEqual({
      published: 2,
      rejected: 2,
    });
    const s = await loadStructure(admin, packs[0]!, "stone-box");
    // The later upload wins, shrunk to its blocks.
    expect(s?.structure).toEqual({
      format: 1,
      size: [1, 2, 1],
      palette: [{ block: "minecraft:stone" }],
      blocks: [
        [0, 0, 0, 0],
        [0, 1, 0, 0],
      ],
    });
    expect(s?.source).toBe("upload");
    const rows = await asAccount(db, accountId, (tx) =>
      tx.structureUpload.findMany({ where: { accountId }, orderBy: { createdAt: "asc" } }),
    );
    // The first upload made way for the second; the turned-down ones say why.
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      [good.id, "published"],
      [unknown.id, "rejected"],
      [broken.id, "rejected"],
    ]);
    expect(rows.find((r) => r.id === first.id)).toBeUndefined();
    expect(rows[1]?.note).toBe("the build is not in the library any more");
    expect(rows[2]?.note).toBe("block 0: outside the size");
    expect(logs.join("\n")).toMatch(
      /structure for stone-box published \(upload, 2 blocks, 1×2×1\)/,
    );
    // Nothing more to do on the next look.
    expect(await structuresTick(db, admin, accountId)).toEqual({ published: 0, rejected: 0 });
  });

  it("carries structures to the next pack version with their build", async () => {
    expect(await carryStructures(admin, packs[1]!)).toBe(1);
    expect([...(await structureKeys(admin, packs[1]!))]).toEqual(["stone-box"]);
    expect(await carryStructures(admin, packs[1]!)).toBe(0);
  });

  it("keeps the shared tables read-only for the app", async () => {
    if (!process.env.APP_DATABASE_URL) return;
    await expect(
      db.packStructure.create({
        data: { packId: packs[0]!, key: "x", content: {}, source: "upload" },
      }),
    ).rejects.toThrow();
  });
});
