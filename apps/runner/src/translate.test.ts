import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { importQuestBook, importTexts, parseQuestBook } from "@questline/minecraft";
import { readQuestBookFiles } from "@questline/minecraft/read";
import { BATCH_ITEMS, TRANSLATE_JOB, nextBatch, parseLanes, translateTick } from "./translate";

describe("translation lanes from RUNNER_TRANSLATE_LANES", () => {
  it("are none when unset: one batch at a time, as before", () => {
    expect(parseLanes(undefined)).toEqual([]);
    expect(parseLanes("")).toEqual([]);
    expect(parseLanes(" , ")).toEqual([]);
  });

  it("are named per provider, up to two each", () => {
    expect(parseLanes("gemini:2,claude:2").map((l) => l.name)).toEqual([
      "gemini-1",
      "gemini-2",
      "claude-1",
      "claude-2",
    ]);
    expect(parseLanes(" Claude , gemini:2 ")).toEqual([
      { name: "claude-1", provider: "claude" },
      { name: "gemini-1", provider: "gemini" },
      { name: "gemini-2", provider: "gemini" },
    ]);
  });

  it("refuse anything else", () => {
    expect(() => parseLanes("gemini:3")).toThrow(/1 to 2/);
    expect(() => parseLanes("claude:0")).toThrow(/1 to 2/);
    expect(() => parseLanes("openai:1")).toThrow(/not a lane/);
    expect(() => parseLanes("gemini:1,gemini:1")).toThrow(/twice/);
    expect(() => parseLanes("gemini:x")).toThrow(/not a lane/);
  });
});

describe("picking the next batch", () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ key: `k${i}`, text: "Hello" }));

  it("never gives an entry another batch holds, in that language", () => {
    const taken = new Set<string>();
    const a = nextBatch(entries, "fr", taken)!;
    const b = nextBatch(entries, "fr", taken)!;
    expect(a).toHaveLength(BATCH_ITEMS);
    expect(b).toHaveLength(BATCH_ITEMS);
    expect(b[0]!.key).toBe(`k${BATCH_ITEMS}`);
    expect(new Set([...a, ...b].map((e) => e.key)).size).toBe(2 * BATCH_ITEMS);
    // Another language is another text: the same keys are free there.
    expect(nextBatch(entries, "de", taken)![0]!.key).toBe("k0");
    // Nothing left: null.
    nextBatch(entries, "fr", taken);
    nextBatch(entries, "fr", taken);
    expect(nextBatch(entries, "fr", taken)).toBeNull();
  });
});

const FIXTURE = fileURLToPath(
  new URL("../../../packages/adapters/minecraft/src/fixtures/questbook", import.meta.url),
);

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("translation lanes against Postgres", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db; // owns the tables, as packDb does in the runner
  const tag = `tr-${Date.now()}`;
  const game = { key: `atmons-tr-${tag}`, name: "All the Mons (translate test)" };
  let accountId = "";
  let packId = "";
  const lanes = parseLanes("gemini:2,claude:2");
  type In = { lang: string; entries: { key: string }[]; lane?: { name: string } };
  const runs = async () =>
    (
      await admin.aiRun.findMany({
        where: { accountId, job: TRANSLATE_JOB },
        orderBy: { queuedAt: "asc" },
      })
    ).map((r) => ({ ...r, in: r.input as unknown as In }));
  const keysOf = (rs: { in: In; outcome: string }[]) =>
    rs
      .filter((r) => ["QUEUED", "RUNNING"].includes(r.outcome))
      .flatMap((r) => r.in.entries.map((e) => e.key));

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    accountId = (
      await admin.account.create({ data: { steamId: tag, displayName: "O", isOwner: true } })
    ).id;
    packId = (
      await importQuestBook(admin, parseQuestBook(readQuestBookFiles(FIXTURE)), "1.0.0", game)
    ).packId;
    const en = new Map(
      Array.from({ length: 200 }, (_, i) => [
        `quest.${i.toString(16).toUpperCase().padStart(16, "0")}.title`,
        `Quest ${i}`,
      ]),
    );
    await importTexts(admin, packId, en);
  });

  afterAll(async () => {
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.delete({ where: { id: accountId } });
    await admin.packText.deleteMany({ where: { packId } });
    await admin.edge.deleteMany({ where: { from: { packId } } });
    await admin.node.deleteMany({ where: { packId } });
    await admin.knowledgePack.deleteMany({ where: { gameKey: game.key } });
    await admin.game.delete({ where: { key: game.key } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  const tickAt = (now: Date, o: Parameters<typeof translateTick>[6] = {}) =>
    translateTick(db, admin, accountId, ["fr"], now, undefined, {
      lanes,
      gameKey: game.key,
      ...o,
    });

  it("queues a batch per lane, never two batches with the same entry", async () => {
    const now = new Date();
    expect(await tickAt(now)).toHaveLength(4);
    // Every lane has its run: nothing more.
    expect(await tickAt(now)).toEqual([]);
    const rs = await runs();
    expect(rs.map((r) => r.in.lane?.name).sort()).toEqual(lanes.map((l) => l.name).sort());
    const keys = keysOf(rs);
    expect(keys).toHaveLength(4 * BATCH_ITEMS);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("refills a lane whose run ended, and holds back only the lanes of a provider that failed", async () => {
    const now = new Date();
    const first4 = await runs();
    const g1 = first4.find((r) => r.in.lane?.name === "gemini-1");
    const c1 = first4.find((r) => r.in.lane?.name === "claude-1");
    // gemini-1 failed; claude-1 ended well, with one text translated.
    await admin.aiRun.update({
      where: { id: g1!.id },
      data: { outcome: "FAILED", provider: "gemini", finishedAt: now },
    });
    const first = c1!.in.entries[0]!.key;
    await admin.aiRun.update({
      where: { id: c1!.id },
      data: {
        outcome: "OK",
        finishedAt: now,
        result: { translations: [{ key: first, text: "Quête" }] },
      },
    });
    const queued = await tickAt(now);
    expect(queued).toHaveLength(1);
    const rs = await runs();
    const fresh = rs.find((r) => r.id === queued[0])!;
    expect(fresh.in.lane?.name).toBe("claude-1");
    // Disjoint from the batches still open, and the kept text is not asked again.
    const keys = keysOf(rs);
    expect(new Set(keys).size).toBe(keys.length);
    expect(fresh.in.entries.map((e) => e.key)).not.toContain(first);
    const saved = await admin.packText.findUnique({
      where: { packId_lang_key: { packId, lang: "fr", key: first } },
    });
    expect(saved).toMatchObject({ text: "Quête", source: "ai" });

    // Half an hour later gemini-1 gets work again.
    const later = new Date(now.getTime() + 31 * 60_000);
    expect(await tickAt(later)).toHaveLength(1);
  });

  it("gives no batch to the lanes of a provider that cannot take work", async () => {
    const now = new Date(Date.now() + 31 * 60_000);
    const open = (await runs()).filter((r) => r.outcome === "QUEUED");
    await admin.aiRun.updateMany({
      where: { id: { in: open.map((r) => r.id) } },
      data: { outcome: "CANCELLED", finishedAt: new Date() },
    });
    const later = new Date(now.getTime() + 31 * 60_000);
    const queued = await tickAt(later, { providerOpen: (p) => p === "gemini" });
    const rs = await runs();
    expect(queued.map((id) => rs.find((r) => r.id === id)!.in.lane?.name).sort()).toEqual([
      "gemini-1",
      "gemini-2",
    ]);
  });

  it("without lanes, queues one batch at a time as before", async () => {
    const now = new Date(Date.now() + 2 * 3_600_000);
    // Two lane runs are still queued: nothing until they end.
    expect(
      await translateTick(db, admin, accountId, ["fr"], now, undefined, { gameKey: game.key }),
    ).toEqual([]);
    await admin.aiRun.updateMany({
      where: { accountId, outcome: "QUEUED" },
      data: { outcome: "OK", finishedAt: now, result: { translations: [] } },
    });
    const queued = await translateTick(db, admin, accountId, ["fr"], now, undefined, {
      gameKey: game.key,
    });
    expect(queued).toHaveLength(1);
    expect((await runs()).find((r) => r.id === queued[0])!.in.lane).toBeUndefined();
  });
});
