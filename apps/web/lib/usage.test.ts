import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { accountForDevice, hashToken, latestUsage, recordUsage, usageInput } from "./usage";

const reading = {
  fiveHourPct: 12.5,
  fiveHourResetsAt: "2026-12-04T20:00:00.000Z",
  weekPct: 55,
  weekResetsAt: "2026-12-09T17:00:00.000Z",
};

describe("usage input", () => {
  it("accepts a reading and rejects bad ones", () => {
    expect(usageInput.safeParse(reading).success).toBe(true);
    expect(usageInput.safeParse({ ...reading, weekPct: 120 }).success).toBe(false);
    expect(usageInput.safeParse({ ...reading, fiveHourResetsAt: "soon" }).success).toBe(false);
    expect(usageInput.safeParse({ ...reading, accountId: "x" }).success).toBe(false);
  });
});

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/web test
describe.skipIf(!process.env.DATABASE_URL)("usage against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let a = "";
  let b = "";
  const tag = `usage-${Date.now()}`;
  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
    await admin.device.create({
      data: { accountId: a, kind: "DESKTOP_AGENT", tokenHash: hashToken("qld_a") },
    });
    await admin.device.create({
      data: { accountId: b, kind: "AI_CLIENT", tokenHash: hashToken("qld_ai") },
    });
  });
  afterAll(async () => {
    const accountId = { in: [a, b] };
    await admin.usageReading.deleteMany({ where: { accountId } });
    await admin.device.deleteMany({ where: { accountId } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await db.$disconnect();
    await admin.$disconnect();
  });

  it("finds the account only for a desktop-agent token", async () => {
    expect(await accountForDevice(db, "Bearer qld_a")).toBe(a);
    expect(await accountForDevice(db, "Bearer qld_ai")).toBeNull();
    expect(await accountForDevice(db, "Bearer nope")).toBeNull();
    expect(await accountForDevice(db, null)).toBeNull();
  });

  it("keeps one reading a minute and scopes the latest to the account", async () => {
    const t0 = new Date("2026-12-04T10:00:00Z");
    expect((await recordUsage(db, a, reading, "statusline", t0)).stored).toBe(true);
    expect(
      (
        await recordUsage(
          db,
          a,
          { ...reading, weekPct: 56 },
          "statusline",
          new Date(t0.getTime() + 30_000),
        )
      ).stored,
    ).toBe(false);
    expect(
      (
        await recordUsage(
          db,
          a,
          { ...reading, weekPct: 57 },
          "statusline",
          new Date(t0.getTime() + 61_000),
        )
      ).stored,
    ).toBe(true);
    expect((await latestUsage(db, a))?.weekPct).toBe(57);
    expect(await latestUsage(db, b)).toBeNull();
  });
});
