import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODELS } from "@questline/ai";
import { generateKeyPair, sealKey } from "@questline/ai/keys";
import { createDb, type Db } from "@questline/db";
import type { ExecRequest } from "./exec";
import { prismaKeyDeps } from "./key-runner";
import { keyRoute, keyTick } from "./keyrun";
import { emptyResult } from "./provider";
import { prismaStore } from "./store";

describe("a friend's route", () => {
  it("keeps the job's Claude route, and puts other jobs on Sonnet", () => {
    expect(keyRoute("ask").model).toMatch(/^claude-/);
    expect(keyRoute("no-such-job")).toEqual({ model: MODELS.sonnet, effort: "medium" });
  });
});

// These need a migrated Postgres with the app role: DATABASE_URL=... APP_DATABASE_URL=... pnpm test
describe.skipIf(!process.env.DATABASE_URL)("the key runner against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `key-${Date.now()}`;
  const ids = { owner: "", friend: "", rules: "" };
  const pair = generateKeyPair();
  const friendKey = "sk-ant-api03-" + "f".repeat(40);
  const calls: { req: ExecRequest; apiKey: string; devices: number }[] = [];

  const queue = (accountId: string, job: string) =>
    admin.aiRun.create({
      data: {
        accountId,
        job,
        trigger: "user",
        provider: "claude",
        model: "x",
        effort: "low",
        outcome: "QUEUED",
      },
    });
  const run = (id: string) => admin.aiRun.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    const make = (suffix: string, data: object) =>
      admin.account.create({ data: { steamId: `${tag}-${suffix}`, displayName: suffix, ...data } });
    // The owner's row says "own key" too: the key runner must still never take the owner's jobs.
    ids.owner = (
      await make("owner", {
        isOwner: true,
        aiMode: "OWN_API_KEY",
        aiKeyEncrypted: sealKey("sk-ant-api03-" + "o".repeat(40), pair.publicKey),
      })
    ).id;
    ids.friend = (
      await make("friend", {
        aiMode: "OWN_API_KEY",
        aiKeyEncrypted: sealKey(friendKey, pair.publicKey),
        aiCapUsd: 1,
      })
    ).id;
    ids.rules = (await make("rules", {})).id;
  });

  afterAll(async () => {
    const accountId = { in: Object.values(ids) };
    await admin.device.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  const deps = () => {
    const d = prismaKeyDeps(db, {
      privateKey: pair.privateKey,
      mcpUrl: "http://127.0.0.1:1/mcp",
      home: "/nonexistent",
    });
    d.log = () => {};
    d.run = async (req, apiKey) => {
      const devices = await admin.device.count({
        where: { accountId: ids.friend, kind: "AI_CLIENT" },
      });
      calls.push({ req, apiKey, devices });
      return { ...emptyResult(), ok: true, costUsd: 0.3, structured: { ok: true } };
    };
    return d;
  };

  it("runs a friend's job on their own key, never the owner's or a rules-only friend's", async () => {
    const mine = await queue(ids.owner, "ping");
    const theirs = await queue(ids.friend, "ping");
    const rules = await queue(ids.rules, "ping");
    const listed = await deps().accounts();
    expect(listed).toContain(ids.friend);
    expect(listed).not.toContain(ids.owner);
    expect(listed).not.toContain(ids.rules);

    expect(await keyTick(deps())).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.apiKey).toBe(friendKey);
    expect(calls[0]!.req.mcp?.token).toMatch(/^qlt_/);
    // A token existed for the run, on the friend's account, and is gone after it.
    expect(calls[0]!.devices).toBe(1);
    expect(await admin.device.count({ where: { accountId: ids.friend } })).toBe(0);
    expect(calls[0]!.req.maxBudgetUsd).toBeLessThanOrEqual(1);
    expect(await run(theirs.id)).toMatchObject({
      outcome: "OK",
      paidBy: "key",
      costUsdEstimate: 0.3,
    });
    expect((await run(mine.id)).outcome).toBe("QUEUED");
    expect((await run(rules.id)).outcome).toBe("QUEUED");
  });

  it("leaves friends' runs to the key runner: the owner's runner sees only the owner's", async () => {
    const theirs = await queue(ids.friend, "ask");
    const owner = prismaStore(db, ids.owner);
    const seen = await owner.candidates(new Date(), 50);
    expect(seen.some((r) => r.id === theirs.id)).toBe(false);
    expect(await owner.claim(theirs.id, {})).toBe(false);
    await admin.aiRun.delete({ where: { id: theirs.id } });
  });

  it("refuses the owner's pack jobs, and stops at the monthly cap", async () => {
    const pack = await queue(ids.friend, "translate");
    await keyTick(deps());
    expect(await run(pack.id)).toMatchObject({ outcome: "FAILED", paidBy: "key" });
    expect((await run(pack.id)).error).toContain("does not run on a friend's key");

    // $0.30 spent of $1: a run may spend $0.70 at most (ping's own guard is lower).
    const more = await queue(ids.friend, "ping");
    await admin.aiRun.updateMany({
      where: { accountId: ids.friend, outcome: "OK" },
      data: { costUsdEstimate: 1, startedAt: new Date() },
    });
    await keyTick(deps());
    const capped = await run(more.id);
    expect(capped.outcome).toBe("FAILED");
    expect(capped.error).toContain("monthly cap of $1");
    expect(calls).toHaveLength(1);
  });
});
