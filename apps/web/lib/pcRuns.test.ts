import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { claimPcRun, finishPcRun, pcRoute } from "./pcRuns";
import { loadOwnAi, saveOwnAi, testOwnKey } from "./ownAi";
import { hashToken } from "./usage";

// These need a migrated Postgres, like the other account tests.
describe.skipIf(!process.env.DATABASE_URL)("a friend's AI on their PC against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `pc-${Date.now()}`;
  const ids = { owner: "", pc: "", other: "", rules: "" };
  const url = "https://questline.test/mcp";

  const queue = (accountId: string, job: string, queuedAt = new Date()) =>
    admin.aiRun.create({
      data: {
        accountId,
        job,
        trigger: "user",
        provider: "claude",
        model: "x",
        effort: "low",
        outcome: "QUEUED",
        queuedAt,
      },
    });
  const run = (id: string) => admin.aiRun.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    const make = (s: string, data: object) =>
      admin.account.create({ data: { steamId: `${tag}-${s}`, displayName: s, ...data } });
    ids.owner = (await make("owner", { isOwner: true, aiMode: "OWN_PLAN_DESKTOP" })).id;
    ids.pc = (await make("pc", { aiMode: "OWN_PLAN_DESKTOP" })).id;
    ids.other = (await make("other", { aiMode: "OWN_PLAN_DESKTOP" })).id;
    ids.rules = (await make("rules", {})).id;
  });

  afterAll(async () => {
    const accountId = { in: Object.values(ids) };
    await admin.device.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("serves a friend on their PC only, never the owner or a friend on rules", async () => {
    await queue(ids.owner, "ping");
    await queue(ids.rules, "ping");
    await expect(claimPcRun(db, ids.owner, url)).rejects.toThrow(/owner's jobs run on the server/);
    await expect(claimPcRun(db, ids.rules, url)).rejects.toThrow(/My plan, on my PC/);
  });

  it("hands out the friend's own job with a token for their account only, then records it", async () => {
    const theirs = await queue(ids.pc, "ask");
    const pack = await queue(ids.pc, "translate");
    const elsewhere = await queue(ids.other, "ping");

    const claim = await claimPcRun(db, ids.pc, url);
    expect(claim).toMatchObject({ id: theirs.id, job: "ask", mcp: { url } });
    expect(claim!.model).toMatch(/^claude-/);
    expect(await run(theirs.id)).toMatchObject({ outcome: "RUNNING", paidBy: "pc" });
    const device = await admin.device.findUniqueOrThrow({
      where: { tokenHash: hashToken(claim!.mcp.token) },
    });
    expect(device).toMatchObject({ accountId: ids.pc, kind: "AI_CLIENT" });
    // Pack work is not a friend's job; another friend's run is theirs to take.
    expect(await claimPcRun(db, ids.pc, url)).toBeNull();
    expect((await run(pack.id)).outcome).toBe("QUEUED");
    expect((await run(elsewhere.id)).outcome).toBe("QUEUED");

    // Another account cannot report this run.
    expect(await finishPcRun(db, ids.other, theirs.id, { ok: true })).toBe(false);
    expect(
      await finishPcRun(db, ids.pc, theirs.id, {
        ok: true,
        result: { answer: "hi" },
        costUsd: 0.02,
        weekPct: 31,
      }),
    ).toBe(true);
    expect(await run(theirs.id)).toMatchObject({
      outcome: "OK",
      result: { answer: "hi" },
      weekPctAfter: 31,
    });
    expect(await admin.device.count({ where: { id: device.id } })).toBe(0);
    // Reported once only.
    expect(await finishPcRun(db, ids.pc, theirs.id, { ok: false })).toBe(false);
  });

  it("keeps jobs waiting for the PC with no limit, and shows the PC's state", async () => {
    const old = await queue(ids.other, "ask", new Date(Date.now() - 30 * 24 * 3_600_000));
    await admin.device.create({
      data: {
        accountId: ids.other,
        kind: "DESKTOP_AGENT",
        tokenHash: `${tag}-d`,
        lastSeen: new Date(),
      },
    });
    const view = await loadOwnAi(db, ids.other);
    expect((await run(old.id)).outcome).toBe("QUEUED");
    expect(view.mode).toBe("OWN_PLAN_DESKTOP");
    expect(view.pc).toMatchObject({ online: true, waiting: 2 });
  });

  it("runs on Antigravity when the PC has no Claude Code free, and waits with neither", async () => {
    expect(pcRoute("ask", ["claude", "gemini"])).toMatchObject({ provider: "claude" });
    expect(pcRoute("ask", ["gemini"])).toEqual({ provider: "gemini", model: null, effort: "low" });
    expect(pcRoute("ask", [])).toBeNull();
    const id = (await claimPcRun(db, ids.other, url, ["gemini"]))!.id;
    expect(await run(id)).toMatchObject({ outcome: "RUNNING", provider: "gemini", model: "agy" });
    expect(await claimPcRun(db, ids.other, url, [])).toBeNull();
  });

  it("switches a friend to their PC and queues a test for it", async () => {
    await admin.aiRun.deleteMany({ where: { accountId: ids.rules } });
    await saveOwnAi(db, ids.rules, { mode: "OWN_PLAN_DESKTOP" });
    const id = await testOwnKey(db, ids.rules);
    expect(await run(id)).toMatchObject({ job: "ping", outcome: "QUEUED", paidBy: "pc" });
    expect((await claimPcRun(db, ids.rules, url))?.id).toBe(id);
  });
});
