import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { hasRunFor, ownerAccountId, prismaStore, queueRun } from "./store";

// Needs a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/runner test
describe.skipIf(!process.env.DATABASE_URL)("runner store against Postgres", () => {
  let db: Db; // the app's connection, under row-level security when APP_DATABASE_URL is set
  let admin: Db;
  const tag = `runner-${Date.now()}`;
  const ids = { owner: "", other: "", run: "", otherRun: "" };
  const base = {
    job: "ping",
    trigger: "user",
    provider: "claude",
    model: "claude-haiku-5-5",
    effort: "low",
  };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    ids.owner = (
      await admin.account.create({ data: { steamId: `${tag}-o`, displayName: "O", isOwner: true } })
    ).id;
    ids.other = (
      await admin.account.create({ data: { steamId: `${tag}-x`, displayName: "X" } })
    ).id;
    ids.run = (
      await admin.aiRun.create({ data: { ...base, accountId: ids.owner, outcome: "QUEUED" } })
    ).id;
    ids.otherRun = (
      await admin.aiRun.create({ data: { ...base, accountId: ids.other, outcome: "QUEUED" } })
    ).id;
  });

  afterAll(async () => {
    const accountId = { in: [ids.owner, ids.other] };
    await admin.usageReading.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("works only for the owner", async () => {
    expect(await ownerAccountId(db, `${tag}-o`)).toBe(ids.owner);
    await expect(ownerAccountId(db, `${tag}-x`)).rejects.toThrow(/owner/);
    await expect(ownerAccountId(db, undefined)).rejects.toThrow(/OWNER_STEAM_ID/);
  });

  it("sees, claims and finishes only the owner's runs", async () => {
    const store = prismaStore(db, ids.owner);
    const now = new Date();
    expect((await store.candidates(now, 50)).map((r) => r.id)).toEqual([ids.run]);

    expect(await store.claim(ids.run, { startedAt: now, weekPctBefore: 20 })).toBe(true);
    expect(await store.claim(ids.run, { startedAt: now })).toBe(false);
    expect(await store.claim(ids.otherRun, { startedAt: now })).toBe(false);

    await store.update(ids.run, {
      outcome: "OK",
      weekPctAfter: 21.5,
      finishedAt: now,
      result: { n: 7 },
    });
    await store.update(ids.otherRun, { outcome: "CANCELLED" });
    const [mine, theirs] = await Promise.all([
      admin.aiRun.findUniqueOrThrow({ where: { id: ids.run } }),
      admin.aiRun.findUniqueOrThrow({ where: { id: ids.otherRun } }),
    ]);
    expect(mine).toMatchObject({
      outcome: "OK",
      weekPctBefore: 20,
      weekPctAfter: 21.5,
      result: { n: 7 },
    });
    expect(theirs.outcome).toBe("QUEUED");

    expect(await store.spentPct(new Date(now.getTime() - 60_000))).toEqual({
      interactive: 1.5,
      scheduled: 0,
    });
    expect(await store.estimatePct("ping")).toBeNull(); // one measurement is not enough
  });

  it("records the usage a run reports", async () => {
    const store = prismaStore(db, ids.owner);
    const at = new Date();
    await store.recordUsage(
      {
        fiveHourPct: 22,
        fiveHourResetsAt: new Date(at.getTime() + 3_600_000),
        weekPct: 65,
        weekResetsAt: new Date(at.getTime() + 86_400_000),
        rejectedUntil: null,
      },
      at,
    );
    expect(await store.latestUsage()).toMatchObject({ fiveHourPct: 22, weekPct: 65, readAt: at });
    expect(await prismaStore(db, ids.other).latestUsage()).toBeNull();
  });

  it("marks runs left running by a stopped runner as failed", async () => {
    const stuck = await admin.aiRun.create({
      data: {
        ...base,
        accountId: ids.owner,
        outcome: "RUNNING",
        startedAt: new Date(Date.now() - 60_000),
      },
    });
    expect(await prismaStore(db, ids.owner).failInterrupted(new Date())).toBe(1);
    expect((await admin.aiRun.findUniqueOrThrow({ where: { id: stuck.id } })).outcome).toBe(
      "FAILED",
    );
  });

  it("queues the nightly goal pass at the plan priority, and knows it did for that date", async () => {
    expect(await hasRunFor(db, ids.owner, "nightly_plan", "2026-12-10")).toBe(false);
    const id = await queueRun(db, ids.owner, "nightly_plan", { day: "2026-12-10" }, "schedule");
    const run = await admin.aiRun.findUniqueOrThrow({ where: { id } });
    expect(run).toMatchObject({
      job: "nightly_plan",
      trigger: "schedule",
      priority: 1,
      outcome: "QUEUED",
      provider: "claude",
      model: "claude-sonnet-5-5",
      effort: "high",
    });
    expect(await hasRunFor(db, ids.owner, "nightly_plan", "2026-12-10")).toBe(true);
    expect(await hasRunFor(db, ids.owner, "nightly_plan", "2026-12-11")).toBe(false);
    // Another account's runs are not seen.
    expect(await hasRunFor(db, ids.other, "nightly_plan", "2026-12-10")).toBe(false);
  });

  it("reads the owner's AI settings and keeps the status on their account only (4.2)", async () => {
    await admin.account.update({
      where: { id: ids.owner },
      data: { ai: { providers: { gemini: false }, jobs: { nightly_plan: { model: "opus" } } } },
    });
    const store = prismaStore(db, ids.owner);
    expect(await store.aiSettings()).toMatchObject({
      providers: { claude: true, gemini: false },
      jobs: { nightly_plan: { off: false, model: "opus", effort: null } },
    });
    const id = await queueRun(db, ids.owner, "nightly_plan", { day: "2026-12-12" }, "schedule");
    expect((await admin.aiRun.findUniqueOrThrow({ where: { id } })).model).toBe("claude-opus-5-5");

    await store.recordStatus({ order: "gemini-first", gemini: { installed: true } });
    await store.recordStatus({ claude: { signedIn: true } });
    const [mine, theirs] = await Promise.all([
      admin.account.findUniqueOrThrow({ where: { id: ids.owner } }),
      admin.account.findUniqueOrThrow({ where: { id: ids.other } }),
    ]);
    expect(mine.aiStatus).toMatchObject({
      order: "gemini-first",
      gemini: { installed: true },
      claude: { signedIn: true },
    });
    expect(theirs.aiStatus).toEqual({});
  });
});
