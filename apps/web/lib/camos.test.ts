import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref } from "@questline/mw4";
import { camoInput, doneCamos, packLoaded, setCamo } from "./camos";

describe("camo input", () => {
  it("needs a ref and a yes or no, nothing else", () => {
    expect(camoInput.safeParse({ ref: "mw4:m4:gold", done: true }).success).toBe(true);
    expect(camoInput.safeParse({ ref: "mw4:m4:gold" }).success).toBe(false);
    expect(camoInput.safeParse({ ref: "x", done: true, accountId: "y" }).success).toBe(false);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("camos against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a: string;
  let b: string;
  const tag = `camo-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await loadPack(admin);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.progress.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
  });

  it("marks a camo with its ladder, and unmarks what came after", async () => {
    expect(await packLoaded(db)).toBe(true);
    await setCamo(db, a, { ref: ref.gold("m4"), done: true });
    expect(await doneCamos(db, a)).toHaveLength(8 + 3 + 1);
    await setCamo(db, a, { ref: ref.gold("m4"), done: true }); // twice is harmless
    expect(await doneCamos(db, a)).toHaveLength(12);

    await setCamo(db, a, { ref: ref.military("m4", 8), done: false });
    const left = await doneCamos(db, a);
    expect(left).toHaveLength(10);
    expect(left).not.toContain(ref.gold("m4"));
    expect(left).toContain(ref.military("m4", 7));
  });

  it("keeps accounts apart and refuses gates and unknown refs", async () => {
    expect(await doneCamos(db, b)).toEqual([]);
    expect(await setCamo(db, a, { ref: ref.platinumGate, done: true })).toBeNull();
    expect(await setCamo(db, a, { ref: "mw4:nope", done: true })).toBeNull();
  });
});
