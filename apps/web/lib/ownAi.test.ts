import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPair, openKey } from "@questline/ai/keys";
import { createDb, type Db } from "@questline/db";
import { createInvite, listInvites, MAX_OPEN_INVITES } from "./invites";
import { signInAccount } from "./login";
import { loadOwnAi, saveOwnAi, testOwnKey } from "./ownAi";

// These need a migrated Postgres, like the other account tests.
describe.skipIf(!process.env.DATABASE_URL)("friends' own AI and invites against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `own-${Date.now()}`;
  const ids = { owner: "", friend: "", joined: "" };
  const pair = generateKeyPair();
  const key = "sk-ant-api03-" + "k".repeat(40) + "LAST";

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    process.env.KEY_RUNNER_PUBLIC_KEY = pair.publicKey;
    ids.owner = (
      await admin.account.create({
        data: { steamId: `${tag}-o`, displayName: "O", isOwner: true },
      })
    ).id;
    ids.friend = (
      await admin.account.create({ data: { steamId: `${tag}-f`, displayName: "F" } })
    ).id;
  });

  afterAll(async () => {
    delete process.env.KEY_RUNNER_PUBLIC_KEY;
    const all = Object.values(ids).filter(Boolean);
    await admin.invite.deleteMany({ where: { issuerId: { in: all } } });
    await admin.aiRun.deleteMany({ where: { accountId: { in: all } } });
    await admin.account.deleteMany({ where: { id: { in: all } } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("seals a friend's key so only the key runner can open it", async () => {
    const view = await saveOwnAi(db, ids.friend, { key });
    expect(view).toMatchObject({ mode: "OWN_API_KEY", hint: "…LAST", capUsd: 5, capSet: false });
    expect(JSON.stringify(view)).not.toContain(key);
    const row = await admin.account.findUniqueOrThrow({ where: { id: ids.friend } });
    expect(row.aiKeyEncrypted).not.toContain(key.slice(13));
    expect(openKey(row.aiKeyEncrypted!, pair.privateKey)).toBe(key);
  });

  it("refuses what is not an Anthropic key, and the owner, whose AI is their plans", async () => {
    await expect(saveOwnAi(db, ids.friend, { key: "sk-proj-123" })).rejects.toThrow(/Anthropic/);
    await expect(saveOwnAi(db, ids.owner, { key })).rejects.toThrow(/your own plans/);
    await expect(testOwnKey(db, ids.owner)).rejects.toThrow();
  });

  it("sets the cap, queues one test at a time, and removes the key", async () => {
    expect((await saveOwnAi(db, ids.friend, { capUsd: 12 })).capUsd).toBe(12);
    const run = await testOwnKey(db, ids.friend);
    expect(await admin.aiRun.findUniqueOrThrow({ where: { id: run } })).toMatchObject({
      job: "ping",
      outcome: "QUEUED",
      paidBy: "key",
    });
    await expect(testOwnKey(db, ids.friend)).rejects.toThrow(/already/);
    expect((await loadOwnAi(db, ids.friend)).last).toMatchObject({
      job: "ping",
      outcome: "QUEUED",
    });
    const gone = await saveOwnAi(db, ids.friend, { removeKey: true });
    expect(gone).toMatchObject({ mode: "RULES_ONLY", hint: null });
    await expect(saveOwnAi(db, ids.friend, { mode: "OWN_API_KEY" })).rejects.toThrow(/key first/);
  });

  it("lets any member invite one person for 7 days", async () => {
    const now = new Date();
    const { code, expiresAt } = await createInvite(db, ids.friend, now);
    expect(expiresAt.getTime() - now.getTime()).toBe(7 * 24 * 3_600_000);
    const joined = await signInAccount(db, { steamId: `${tag}-j`, inviteCode: code });
    expect(joined).toBeTruthy();
    ids.joined = joined!;
    // Used once: a second person gets nothing.
    expect(await signInAccount(db, { steamId: `${tag}-x`, inviteCode: code })).toBeNull();
    expect((await listInvites(db, ids.friend))[0]!.usedAt).not.toBeNull();
    for (let i = 0; i < MAX_OPEN_INVITES; i++) await createInvite(db, ids.friend, now);
    await expect(createInvite(db, ids.friend, now)).rejects.toThrow(/open invites/);
  });
});
