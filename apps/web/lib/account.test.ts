import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  AccountError,
  createDevice,
  deleteAccount,
  exportAccount,
  listDevices,
  revokeDevice,
} from "./account";
import { hashToken } from "./usage";

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("devices, export and delete against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a: string;
  let b: string;
  const tag = `test-${Date.now()}`;

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "Ann" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "Bob" } })).id;
  });

  afterAll(async () => {
    for (const id of [a, b]) {
      await admin.share.deleteMany({ where: { OR: [{ ownerId: id }, { friendId: id }] } });
      await admin.event.deleteMany({ where: { accountId: id } });
      await admin.device.deleteMany({ where: { accountId: id } });
      await admin.account.deleteMany({ where: { id } });
    }
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("makes a token once, keeps only its hash, and revokes it without losing what it posted", async () => {
    const { device, token } = await createDevice(db, a, "  Gaming PC ");
    expect(device.label).toBe("Gaming PC");
    const row = await admin.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(await listDevices(db, a))).not.toContain(token);
    await admin.event.create({
      data: {
        accountId: a,
        deviceId: device.id,
        type: "t",
        payload: {},
        occurredAt: new Date(),
        idempotencyKey: `${tag}-e`,
      },
    });
    // Another account cannot revoke it.
    expect(await revokeDevice(db, b, device.id)).toBe(false);
    expect(await revokeDevice(db, a, device.id)).toBe(true);
    expect(await listDevices(db, a)).toEqual([]);
    expect((await admin.event.findFirstOrThrow({ where: { accountId: a } })).deviceId).toBeNull();
    await expect(createDevice(db, a, " ")).rejects.toBeInstanceOf(AccountError);
  });

  it("exports the account's own data without its secrets", async () => {
    await admin.account.update({ where: { id: a }, data: { aiKeyEncrypted: "secret-key" } });
    const { token } = await createDevice(db, a, "PC");
    await admin.calendarFeed.create({
      data: { accountId: a, name: "Work", url: "https://example.test/secret.ics" },
    });
    const text = JSON.stringify(await exportAccount(db, a));
    expect(text).toContain("Ann");
    expect(text).toContain("Work");
    for (const secret of ["secret-key", hashToken(token), "secret.ics", "Bob"])
      expect(text).not.toContain(secret);
  });

  it("deletes everything of the account only, and only when its name is typed", async () => {
    const task = await admin.task.create({ data: { accountId: a, title: "t" } });
    await admin.comment.create({
      data: { accountId: a, taskId: task.id, author: "USER", body: "hi" },
    });
    const plan = await admin.dayPlan.create({
      data: { accountId: a, day: new Date("2026-12-10") },
    });
    await admin.block.create({
      data: {
        dayPlanId: plan.id,
        taskId: task.id,
        startsAt: new Date(),
        endsAt: new Date(),
        kind: "task",
      },
    });
    await createDevice(db, a, "Another");
    await admin.share.create({ data: { ownerId: b, friendId: a, scope: "availability" } });
    await admin.task.create({ data: { accountId: b, title: "keep" } });

    await expect(deleteAccount(db, a, "ann")).rejects.toBeInstanceOf(AccountError);
    expect(await admin.account.count({ where: { id: a } })).toBe(1);

    expect(await deleteAccount(db, a, "Ann")).toBe(true);
    expect(await admin.account.count({ where: { id: a } })).toBe(0);
    expect(await admin.task.count({ where: { accountId: a } })).toBe(0);
    expect(await admin.device.count({ where: { accountId: a } })).toBe(0);
    expect(await admin.share.count({ where: { friendId: a } })).toBe(0);
    expect(await admin.task.count({ where: { accountId: b } })).toBe(1);
    expect(await deleteAccount(db, a, "Ann")).toBe(false);
    await admin.task.deleteMany({ where: { accountId: b } });
  });
});
