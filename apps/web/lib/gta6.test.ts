import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref } from "@questline/gta6";
import { gta6Input, gta6State, setGta6 } from "./gta6";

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

  // From here on, account B writes its own state.
  const have = async (id: string) => (await gta6State(db, b)).counters[id] ?? 0;
  const set = (input: Parameters<typeof setGta6>[2]) => setGta6(db, b, input);

  it("steps a counter, within zero and what exists", async () => {
    const stunts = ref.line("stunts");
    await set({ ref: stunts, delta: -5 });
    expect(await have("stunts")).toBe(0);
    await set({ ref: stunts, delta: 10 });
    await set({ ref: stunts, delta: 1000 });
    expect(await have("stunts")).toBe(397);
    // The other account's count is untouched.
    expect((await gta6State(db, a)).counters.stunts).toBe(120);
  });

  it("counts every step when two screens count at once", async () => {
    const jobs = ref.line("gang-operations");
    await Promise.all(Array.from({ length: 8 }, () => set({ ref: jobs, delta: 1 })));
    expect(await have("gang-operations")).toBe(8);
  });

  it("sets the number read in game, lower too", async () => {
    const bills = ref.line("marked-bills-fenced");
    await set({ ref: bills, count: 260_000 });
    expect(await have("marked-bills-fenced")).toBe(260_000);
    await set({ ref: bills, count: 90_000 });
    expect(await have("marked-bills-fenced")).toBe(90_000);
  });

  it("marks a line done, and undoing gives back the count", async () => {
    const cards = ref.line("card-sets");
    await set({ ref: cards, delta: 4 });
    await set({ ref: cards, done: true });
    expect(await have("card-sets")).toBe(15);
    await set({ ref: cards, done: false });
    expect(await have("card-sets")).toBe(4);
    // A line counted up to its target has nothing earlier to go back to.
    await set({ ref: cards, count: 15 });
    await set({ ref: cards, done: false });
    expect(await have("card-sets")).toBe(0);
  });

  it("steps down from the target of a line marked done", async () => {
    const jobs = ref.line("payday-loan-jobs");
    await set({ ref: jobs, done: true });
    await set({ ref: jobs, delta: -1 });
    expect(await have("payday-loan-jobs")).toBe(6);
  });

  it("marks and unmarks a trophy, and refuses what is not one", async () => {
    const trophy = ref.trophy("sneakthief");
    expect(await set({ ref: trophy, done: true })).toBeTruthy();
    expect((await gta6State(db, b)).trophies).toEqual(["sneakthief"]);
    await set({ ref: trophy, done: false });
    expect((await gta6State(db, b)).trophies).toEqual([]);
    expect(await set({ ref: trophy, delta: 1 })).toBeNull();
    expect(await set({ ref: ref.completion, done: true })).toBeNull();
    expect(await set({ ref: "mw4:m4:gold", done: true })).toBeNull();
  });
});

describe("GTA 6 input", () => {
  it("takes one thing to do at a time, in whole numbers", () => {
    const line = ref.line("stunts");
    expect(gta6Input.safeParse({ ref: line, delta: 5 }).success).toBe(true);
    for (const bad of [
      { ref: line },
      { ref: line, delta: 0 },
      { ref: line, delta: 1.5 },
      { ref: line, count: -1 },
      { ref: line, delta: 1, done: true },
      { ref: line, done: true, accountId: "x" },
    ]) {
      expect(gta6Input.safeParse(bad).success).toBe(false);
    }
  });
});
