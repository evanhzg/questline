import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref } from "@questline/mw4";
import { addCount, camoInput, camoState, packLoaded, setCamo } from "./camos";

const doneCamos = async (db: Db, id: string) => (await camoState(db, id)).done;

describe("camo input", () => {
  it("needs a ref and a yes or no, nothing else", () => {
    expect(camoInput.safeParse({ ref: "mw4:m4:gold", done: true }).success).toBe(true);
    expect(camoInput.safeParse({ ref: "mw4:m4:gold" }).success).toBe(false);
    expect(camoInput.safeParse({ ref: "x", done: true, accountId: "y" }).success).toBe(false);
  });

  it("or a mode and a small step of a counter", () => {
    const step = { ref: "mw4:m4:myriad", mode: "mp", delta: 5 };
    expect(camoInput.safeParse(step).success).toBe(true);
    for (const bad of [
      { delta: 0 },
      { delta: 11 },
      { delta: 1.5 },
      { mode: "br" },
      { done: true },
    ]) {
      expect(camoInput.safeParse({ ...step, ...bad }).success).toBe(false);
    }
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

  it("counts per mode, within zero and the target, and marks done on reaching it", async () => {
    const myriad = ref.special("m4", "Myriad"); // 20 in Multiplayer, 75 in DMZ
    const add = (mode: "mp" | "dmz", delta: number) =>
      addCount(db, b, { ref: myriad, mode, delta });
    await add("mp", -1);
    await add("mp", 10);
    await add("dmz", 5);
    expect((await camoState(db, b)).counts[myriad]).toEqual({ mp: 10, dmz: 5 });
    expect(await doneCamos(db, b)).toEqual([]);

    await Promise.all([add("mp", 5), add("mp", 1)]); // two screens at once
    expect((await camoState(db, b)).counts[myriad]?.mp).toBe(16);
    await add("mp", 10);
    expect((await camoState(db, b)).counts[myriad]).toEqual({ mp: 20, dmz: 5 });
    expect(await doneCamos(db, b)).toEqual([myriad]);
    expect((await camoState(db, a)).counts).toEqual({});

    await setCamo(db, b, { ref: myriad, done: false }); // undo keeps the count
    expect((await camoState(db, b)).counts[myriad]?.mp).toBe(20);
  });

  it("fills the ladder when a count completes a later camo", async () => {
    const platinum = ref.platinum("axion"); // 25 headshots in Warzone
    for (const delta of [10, 10, 5]) await addCount(db, b, { ref: platinum, mode: "wz", delta });
    expect(await doneCamos(db, b)).toContain(ref.gold("axion"));
  });

  it("has no counter for levels or in a mode a camo lacks", async () => {
    const level = { ref: ref.military("m4", 1), mode: "mp", delta: 1 } as const;
    expect(await addCount(db, a, level)).toBeNull();
    const mpOnly = { ref: ref.mastery("mercurial-drift"), mode: "wz", delta: 1 } as const;
    expect(await addCount(db, a, mpOnly)).toBeNull();
  });

  it("keeps accounts apart and refuses gates and unknown refs", async () => {
    expect(await doneCamos(db, b)).not.toContain(ref.gold("m4"));
    expect(await setCamo(db, a, { ref: ref.platinumGate, done: true })).toBeNull();
    expect(await setCamo(db, a, { ref: "mw4:nope", done: true })).toBeNull();
  });
});
