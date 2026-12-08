import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { loadPack, ref, type OcrScreen } from "@questline/gta6";
import { gta6State } from "./gta6";
import {
  applyReading,
  gameParam,
  pendingReadings,
  readingInput,
  recordReading,
  type ReadingInput,
} from "./readings";

const box = (text: string, x: number, y: number, h = 30) => ({ text, x, y, w: 200, h });
// A drawn Progress / Collections page: 4 of 18 card sets, 120 of 397 stunts.
const collections: OcrScreen = {
  width: 1920,
  height: 1080,
  lines: [
    box("PROGRESS / COLLECTIONS", 30, 20),
    box("Collectible Card Sets", 600, 200),
    box("4/18", 1500, 200),
    box("Stunts", 600, 260),
    box("120/397", 1500, 260),
  ],
};
const upload = (imageHash: string, screen = collections): ReadingInput => ({
  game: "gta6",
  source: "upload",
  imageHash,
  capturedAt: new Date().toISOString(),
  screen,
});
const hash = (n: number) => `9a${n.toString(16).padStart(62, "0")}`;

describe("GTA 6 reading input", () => {
  it("takes the text of a screenshot read in the browser, and nothing else", () => {
    expect(readingInput.safeParse(upload(hash(1))).success).toBe(true);
    // No counters from the desktop agent's second OCR, no device sources, no fields.
    const withCounters = { ...upload(hash(1)), screen: { ...collections, counters: [] } };
    expect(readingInput.safeParse(withCounters).success).toBe(false);
    expect(readingInput.safeParse({ ...upload(hash(1)), source: "steam" }).success).toBe(false);
    expect(readingInput.safeParse({ ...upload(hash(1)), fields: [] }).success).toBe(false);
  });

  it("names the game a request asks for", () => {
    expect(gameParam(new Request("http://x/api/readings"))).toBe("mw4");
    expect(gameParam(new Request("http://x/api/readings?game=gta6"))).toBe("gta6");
    expect(gameParam(new Request("http://x/api/readings?game=gta5"))).toBeNull();
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("GTA 6 readings against Postgres", () => {
  let db: Db;
  let admin: Db;
  let a: string;
  const tag = `gta-reading-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await loadPack(admin);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
  }, 60_000);

  afterAll(async () => {
    await admin.reading.deleteMany({ where: { accountId: a } });
    await admin.progress.deleteMany({ where: { accountId: a } });
    await admin.account.delete({ where: { id: a } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("stores a screenshot once, under GTA 6 only, and skips other screens", async () => {
    const first = await recordReading(db, a, null, upload(hash(1)));
    expect(first).toMatchObject({ created: true });
    expect(await recordReading(db, a, null, upload(hash(1)))).toMatchObject({ created: false });
    const other = { ...collections, lines: [box("CALLING CARDS", 100, 60)] };
    expect(await recordReading(db, a, null, upload(hash(2), other))).toEqual({
      skipped: "nothing about GTA 6 progress",
    });
    expect(await pendingReadings(db, a, "mw4")).toEqual([]);
    const [pending] = await pendingReadings(db, a, "gta6");
    expect(pending).toMatchObject({ game: "gta6", subject: "Progress / Collections" });
    expect(pending?.fields.map((f) => f.ref)).toEqual([ref.line("card-sets"), ref.line("stunts")]);
  });

  it("applies the ticked fields as counters read from a screen", async () => {
    const [r] = await pendingReadings(db, a, "gta6");
    expect(await applyReading(db, a, r!.id, [1])).toHaveLength(1);
    const state = await gta6State(db, a);
    expect(state.counters).toEqual({ stunts: 120 });
    const row = await admin.progress.findFirst({
      where: { accountId: a, node: { packRef: ref.line("stunts") } },
    });
    expect(row?.source).toBe("ocr");
    expect(await pendingReadings(db, a, "gta6")).toEqual([]);
  });

  it("marks a trophy earned from the trophy list", async () => {
    const list: OcrScreen = {
      width: 1920,
      height: 1080,
      lines: [
        box("Trophies", 100, 100),
        box("Ten Pin", 300, 200),
        box("Earned 3 Dec 2026", 1400, 200),
      ],
    };
    await recordReading(db, a, null, upload(hash(3), list));
    const [r] = await pendingReadings(db, a, "gta6");
    await applyReading(db, a, r!.id, [0]);
    expect((await gta6State(db, a)).trophies).toContain("ten-pin");
  });
});
