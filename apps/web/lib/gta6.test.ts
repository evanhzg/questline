import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref } from "@questline/gta6";
import { gta6State } from "./gta6";

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("GTA 6 state against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures
  let a: string;
  let b: string;
  const tag = `gta-${Date.now()}`;

  const give = async (accountId: string, packRef: string, state: string, counter = 0) => {
    const node = await admin.node.findFirstOrThrow({ where: { packRef }, select: { id: true } });
    await admin.progress.create({ data: { accountId, nodeId: node.id, state, counter } });
  };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await loadPack(admin);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    await give(a, ref.line("stunts"), "open", 120);
    await give(a, ref.line("bank-jobs"), "done");
    await give(a, ref.line("vaults-hit"), "open", 0);
    await give(a, ref.trophy("ten-pin"), "done");
    await give(a, ref.trophy("sneakthief"), "open");
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.progress.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("reads counters, takes a done line as its target, and lists marked trophies", async () => {
    expect(await gta6State(db, a)).toEqual({
      counters: { stunts: 120, "bank-jobs": 22 },
      trophies: ["ten-pin"],
    });
  });

  it("shows another account nothing of it", async () => {
    expect(await gta6State(db, b)).toEqual({ counters: {}, trophies: [] });
  });
});
