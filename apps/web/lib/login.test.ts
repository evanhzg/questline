import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { signInAccount } from "./login";

describe.skipIf(!process.env.DATABASE_URL)("sign-in against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `login-${Date.now()}`;
  const owner = `${tag}-owner`;
  const friend = `${tag}-friend`;

  beforeAll(() => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
  });
  afterAll(async () => {
    const where = { steamId: { startsWith: tag } };
    await admin.invite.deleteMany({ where: { issuer: where } });
    await admin.account.deleteMany({ where });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("creates the owner once and finds them again", async () => {
    const id = await signInAccount(db, { steamId: owner, ownerSteamId: owner });
    expect(id).toBeTruthy();
    expect((await admin.account.findUnique({ where: { id: id! } }))?.isOwner).toBe(true);
    expect(await signInAccount(db, { steamId: owner })).toBe(id);
  });

  it("needs a valid invite for anyone else, and uses it up", async () => {
    const issuer = (await admin.account.findUniqueOrThrow({ where: { steamId: owner } })).id;
    const codeHash = createHash("sha256").update(tag).digest("hex");
    await admin.invite.create({
      data: { issuerId: issuer, codeHash, expiresAt: new Date(Date.now() + 60_000) },
    });
    expect(await signInAccount(db, { steamId: friend })).toBeNull();
    expect(await signInAccount(db, { steamId: friend, inviteCode: "wrong" })).toBeNull();
    const joined = await signInAccount(db, { steamId: friend, inviteCode: tag });
    expect(joined).toBeTruthy();
    expect((await admin.invite.findUnique({ where: { codeHash } }))?.usedAt).not.toBeNull();
    // 7.7: the invite made them friends with its sender.
    const [aId, bId] = [issuer, joined!].sort();
    expect(
      await admin.friendship.findUnique({ where: { aId_bId: { aId: aId!, bId: bId! } } }),
    ).toMatchObject({ status: "friends", via: "invite" });
    expect(await signInAccount(db, { steamId: `${tag}-late`, inviteCode: tag })).toBeNull();
  });

  it("lets only one of several simultaneous sign-ins use an invite", async () => {
    const issuer = (await admin.account.findUniqueOrThrow({ where: { steamId: owner } })).id;
    for (let round = 0; round < 5; round++) {
      const inviteCode = `${tag}-race-${round}`;
      const codeHash = createHash("sha256").update(inviteCode).digest("hex");
      await admin.invite.create({
        data: { issuerId: issuer, codeHash, expiresAt: new Date(Date.now() + 60_000) },
      });
      const results = await Promise.all(
        [1, 2, 3, 4].map((n) => signInAccount(db, { steamId: `${inviteCode}-${n}`, inviteCode })),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(
        await admin.account.count({ where: { steamId: { startsWith: `${inviteCode}-` } } }),
      ).toBe(1);
    }
  });
});
