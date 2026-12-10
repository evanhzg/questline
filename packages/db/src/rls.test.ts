import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, findDevice, scoped, type Db } from "./index";

// Needs a migrated database with sql/app-role.sql applied, and both connection strings.
const ready = !!(process.env.DATABASE_URL && process.env.APP_DATABASE_URL);

/** Shared game data, readable by everyone. Every other table must have row-level security. */
const SHARED = [
  "Edge",
  "Game",
  "KnowledgePack",
  "Node",
  "PackText",
  "PackWalkthrough",
  "PackItem",
  "PackBuild",
  "PackRecipe",
  "PackTag",
  "PackBlock",
  "PackTexture",
  "PackStructure",
  "_prisma_migrations",
];

describe.skipIf(!ready)("row-level security", () => {
  let app: Db;
  let admin: Db;
  const tag = `rls-${Date.now()}`;
  const ids = {
    a: "",
    b: "",
    taskA: "",
    taskB: "",
    runB: "",
    planA: "",
    feedB: "",
    serverB: "",
  };

  beforeAll(async () => {
    app = createDb(process.env.APP_DATABASE_URL);
    admin = createDb(process.env.DATABASE_URL);
    for (const key of ["a", "b"] as const) {
      const account = await admin.account.create({
        data: { steamId: `${tag}-${key}`, displayName: key },
      });
      ids[key] = account.id;
    }
    ids.taskA = (await admin.task.create({ data: { accountId: ids.a, title: "A" } })).id;
    ids.taskB = (await admin.task.create({ data: { accountId: ids.b, title: "B" } })).id;
    await admin.taskRule.create({ data: { taskId: ids.taskB, rule: {} } });
    await admin.device.create({
      data: { accountId: ids.b, kind: "AI_CLIENT", tokenHash: `${tag}-token` },
    });
    ids.serverB = (
      await admin.device.create({
        data: { accountId: ids.b, kind: "MINECRAFT_SERVER", tokenHash: `${tag}-server` },
      })
    ).id;
    await admin.linkCode.create({
      data: { accountId: ids.a, codeHash: `${tag}-code`, expiresAt: new Date(Date.now() + 60_000) },
    });
    ids.runB = (
      await admin.aiRun.create({
        data: {
          accountId: ids.b,
          job: "test",
          trigger: "user",
          provider: "none",
          model: "none",
          effort: "none",
          outcome: "OK",
        },
      })
    ).id;
    ids.planA = (
      await admin.dayPlan.create({ data: { accountId: ids.a, day: new Date("2026-12-07") } })
    ).id;
    ids.feedB = (
      await admin.calendarFeed.create({
        data: { accountId: ids.b, name: "B", url: `https://example.com/${tag}.ics` },
      })
    ).id;
  });

  afterAll(async () => {
    const accountId = { in: [ids.a, ids.b] };
    await admin.minecraftLink.deleteMany({ where: { accountId } });
    await admin.linkCode.deleteMany({ where: { accountId } });
    await admin.dayPlan.deleteMany({ where: { accountId } });
    await admin.fixedEvent.deleteMany({ where: { accountId } });
    await admin.calendarFeed.deleteMany({ where: { accountId } });
    await admin.comment.deleteMany({ where: { accountId } });
    await admin.task.deleteMany({ where: { accountId } });
    await admin.aiRun.deleteMany({ where: { accountId } });
    await admin.device.deleteMany({ where: { accountId } });
    await admin.account.deleteMany({ where: { id: accountId } });
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("covers every table that is not shared game data", async () => {
    const open = await admin.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`;
    expect(open.map((t) => t.name).filter((n) => !SHARED.includes(n))).toEqual([]);
  });

  it("is in force for the app role", async () => {
    const [role] = await app.$queryRaw<{ bypass: boolean; owns: number }[]>`
      SELECT rolsuper OR rolbypassrls AS bypass,
        (SELECT count(*)::int FROM pg_tables WHERE tableowner = current_user) AS owns
      FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ bypass: false, owns: 0 });
  });

  it("shows nothing without a scope", async () => {
    expect(await app.account.count()).toBe(0);
    expect(await app.task.count()).toBe(0);
    expect(await app.device.count()).toBe(0);
    expect(await app.taskRule.count()).toBe(0);
  });

  it("shows only the scoped account's rows, even to an unfiltered query", async () => {
    const seen = await asAccount(app, ids.a, async (tx) => ({
      accounts: (await tx.account.findMany()).map((x) => x.id),
      tasks: (await tx.task.findMany()).map((x) => x.id),
      rules: await tx.taskRule.count(),
      devices: await tx.device.count(),
    }));
    expect(seen).toEqual({ accounts: [ids.a], tasks: [ids.taskA], rules: 0, devices: 0 });
  });

  it("does not leak the scope to the next query on the connection", async () => {
    await asAccount(app, ids.a, (tx) => tx.task.count());
    expect(await app.task.count()).toBe(0);
  });

  it("blocks changes to another account's rows", async () => {
    const changed = await asAccount(app, ids.a, async (tx) => ({
      updated: (await tx.task.updateMany({ where: { id: ids.taskB }, data: { title: "x" } })).count,
      deleted: (await tx.task.deleteMany({ where: { id: ids.taskB } })).count,
    }));
    expect(changed).toEqual({ updated: 0, deleted: 0 });
    await expect(
      asAccount(app, ids.a, (tx) => tx.task.create({ data: { accountId: ids.b, title: "x" } })),
    ).rejects.toThrow(/row-level security/);
  });

  it("blocks rows that point at another account's rows", async () => {
    const comment = { accountId: ids.a, author: "USER" as const, body: "x" };
    await expect(
      asAccount(app, ids.a, (tx) => tx.comment.create({ data: { ...comment, taskId: ids.taskB } })),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(app, ids.a, (tx) =>
        tx.comment.create({ data: { ...comment, taskId: ids.taskA, aiRunId: ids.runB } }),
      ),
    ).rejects.toThrow(/row-level security/);
    const at = new Date();
    await expect(
      asAccount(app, ids.a, (tx) =>
        tx.block.create({
          data: { dayPlanId: ids.planA, taskId: ids.taskB, startsAt: at, endsAt: at, kind: "play" },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asAccount(app, ids.a, (tx) =>
        tx.fixedEvent.create({
          data: { accountId: ids.a, feedId: ids.feedB, title: "x", startsAt: at, endsAt: at },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("finds a device by its token and nothing else", async () => {
    expect((await findDevice(app, `${tag}-token`))?.accountId).toBe(ids.b);
    expect(await findDevice(app, "wrong")).toBeNull();
    const tasks = await scoped(app, { tokenHash: `${tag}-token` }, (tx) => tx.task.count());
    expect(tasks).toBe(0);
  });

  it("lets a Minecraft server link a player only to the account whose code is redeemed", async () => {
    // B's server, A's code: a friend of B links their player to their own account A.
    const link = (accountId: string, playerUuid: string) => ({
      data: { accountId, deviceId: ids.serverB, playerUuid, playerName: "P" },
    });
    // Without the code, or for another account than the code's, the server cannot make a link.
    await expect(
      scoped(app, { deviceId: ids.serverB }, (tx) => tx.minecraftLink.create(link(ids.a, "p1"))),
    ).rejects.toThrow(/row-level security/);
    await expect(
      scoped(app, { deviceId: ids.serverB, linkHash: `${tag}-code` }, (tx) =>
        tx.minecraftLink.create(link(ids.b, "p1")),
      ),
    ).rejects.toThrow(/row-level security/);
    await scoped(app, { deviceId: ids.serverB, linkHash: `${tag}-code` }, (tx) =>
      tx.minecraftLink.create(link(ids.a, "p1")),
    );
    // The server sees the links made on it; the account sees its own; another account sees none.
    expect(await scoped(app, { deviceId: ids.serverB }, (tx) => tx.minecraftLink.count())).toBe(1);
    expect(await asAccount(app, ids.a, (tx) => tx.minecraftLink.count())).toBe(1);
    expect(await asAccount(app, ids.b, (tx) => tx.minecraftLink.count())).toBe(0);
    expect(await asAccount(app, ids.b, (tx) => tx.linkCode.count())).toBe(0);
  });

  it("cannot write shared game data", async () => {
    await expect(app.game.create({ data: { key: tag, name: "x" } })).rejects.toThrow(
      /permission denied/,
    );
  });
});
