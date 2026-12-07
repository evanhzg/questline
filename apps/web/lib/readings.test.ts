import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref, type OcrScreen } from "@questline/mw4";
import { camoState } from "./camos";
import {
  applyReading,
  decisionInput,
  dismissReading,
  pendingReadings,
  readingInput,
  recordReading,
  type ReadingInput,
} from "./readings";

const box = (text: string, x: number, y: number, h = 18) => ({ text, x, y, w: 100, h });
// A Han 86 camo screen: Smoke at 12 of 20 (Multiplayer), Stormwave at 125 of 125 (DMZ).
const han86: OcrScreen = {
  width: 1920,
  height: 1080,
  lines: [box("HAN 86", 100, 60, 40), box("SMOKE", 1300, 300), box("STORMWAVE", 1300, 500)],
  counters: [
    { ...box("12/20", 1500, 330), conf: 90, sure: true },
    { ...box("125/125", 1500, 530), conf: 90, sure: true },
  ],
};
const input = (imageHash: string, screen = han86): ReadingInput => ({
  game: "mw4",
  source: "steam",
  imageHash,
  capturedAt: new Date().toISOString(),
  screen,
});
const hash = (n: number) => n.toString(16).padStart(64, "0");

describe("reading input", () => {
  it("takes the text of a screen, and nothing that names a camo", () => {
    expect(readingInput.safeParse(input(hash(1))).success).toBe(true);
    expect(readingInput.safeParse({ ...input(hash(1)), fields: [] }).success).toBe(false);
    expect(readingInput.safeParse({ ...input(hash(1)), accountId: "x" }).success).toBe(false);
    expect(readingInput.safeParse({ ...input(hash(1)), imageHash: "abc" }).success).toBe(false);
    const big = { ...han86, lines: Array.from({ length: 501 }, () => box("X", 0, 0)) };
    expect(readingInput.safeParse(input(hash(1), big)).success).toBe(false);
  });

  it("decides by applying ticked fields or dismissing", () => {
    expect(decisionInput.safeParse({ action: "apply", fields: [0, 2] }).success).toBe(true);
    expect(decisionInput.safeParse({ action: "dismiss" }).success).toBe(true);
    expect(decisionInput.safeParse({ action: "apply", fields: [-1] }).success).toBe(false);
    expect(decisionInput.safeParse({ action: "apply" }).success).toBe(false);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("readings against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a: string;
  let b: string;
  const tag = `reading-${Date.now()}`;
  const smoke = ref.special("han-86", "Smoke");
  const stormwave = ref.special("han-86", "Stormwave");

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await loadPack(admin);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  }, 60_000);

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.reading.deleteMany({ where: { accountId: id } });
      await admin.progress.deleteMany({ where: { accountId: id } });
      await admin.account.delete({ where: { id } });
    }
  });

  it("stores a camo screen once, and skips other screens", async () => {
    const first = await recordReading(db, a, null, input(hash(1)));
    expect(first).toMatchObject({ created: true });
    expect(await recordReading(db, a, null, input(hash(1)))).toEqual({
      id: (first as { id: string }).id,
      created: false,
    });
    const other = { ...han86, lines: [box("CALLING CARDS", 100, 60)] };
    expect(await recordReading(db, a, null, input(hash(2), other))).toEqual({
      skipped: "not a camo screen",
    });
    const [pending] = await pendingReadings(db, a);
    expect(pending?.subject).toBe("Han 86");
    expect(pending?.fields.map((f) => f.ref)).toEqual([smoke, stormwave]);
  });

  it("keeps each player's readings to themselves", async () => {
    const [mine] = await pendingReadings(db, a);
    expect(await pendingReadings(db, b)).toEqual([]);
    expect(await applyReading(db, b, mine!.id, [0])).toBeNull();
    expect(await dismissReading(db, b, mine!.id)).toBe(false);
  });

  it("applies only the ticked fields, once, as read from a screen", async () => {
    const [r] = await pendingReadings(db, a);
    const changed = await applyReading(db, a, r!.id, [0]);
    expect(changed?.length).toBeGreaterThan(0);
    const state = await camoState(db, a);
    expect(state.counts[smoke]).toEqual({ mp: 12 });
    expect(state.counts[stormwave]).toBeUndefined();
    const row = await admin.progress.findFirst({
      where: { accountId: a, node: { packRef: smoke } },
    });
    expect(row?.source).toBe("ocr");
    expect(await applyReading(db, a, r!.id, [1])).toBeNull(); // already applied
    expect(await pendingReadings(db, a)).toEqual([]);
  });

  it("marks a camo done when its counter is full, and never unmarks it", async () => {
    await recordReading(db, a, null, input(hash(3)));
    const [r] = await pendingReadings(db, a);
    await applyReading(db, a, r!.id, [1]);
    expect((await camoState(db, a)).done).toContain(stormwave);

    const lower = {
      ...han86,
      counters: [han86.counters[0]!, { ...han86.counters[1]!, text: "3/125" }],
    };
    await recordReading(db, a, null, input(hash(4), lower));
    const [again] = await pendingReadings(db, a);
    await applyReading(db, a, again!.id, [1]);
    expect((await camoState(db, a)).done).toContain(stormwave);
  });

  it("dismisses without changing anything", async () => {
    await recordReading(db, a, null, input(hash(5)));
    const before = await camoState(db, a);
    const [r] = await pendingReadings(db, a);
    expect(await dismissReading(db, a, r!.id)).toBe(true);
    expect(await dismissReading(db, a, r!.id)).toBe(false);
    expect(await camoState(db, a)).toEqual(before);
  });
});
