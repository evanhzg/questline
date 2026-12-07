import { createDb } from "../src/index";

/**
 * Fake players and tasks for development. Never for the live site. A local address is not enough to
 * tell, since the live database is local to its own server, so it also refuses any database that
 * holds a real account.
 */
const url = process.env.DATABASE_URL;
const target = url ? new URL(url) : null;
const local = ["localhost", "127.0.0.1", "[::1]"];
if (!target || !local.includes(target.hostname) || target.searchParams.has("host")) {
  console.error("Refusing: demo data needs DATABASE_URL set to a database on localhost.");
  process.exit(1);
}

const db = createDb(url);
const real = await db.account.count({ where: { NOT: { steamId: { startsWith: "demo-" } } } });
if (real > 0) {
  console.error(`Refusing: this database has ${real} account(s) that are not demo accounts.`);
  await db.$disconnect();
  process.exit(1);
}

// "demo-..." is not a Steam ID, so nobody can sign in as these.
const players = [
  {
    id: "demo-account-owner",
    steamId: "demo-owner",
    displayName: "Demo Owner",
    tasks: [
      { title: "Learn three Mirage smokes", gameKey: "cs2", status: "DOING", estimateMin: 30 },
      { title: "Gather iron for the first farm", gameKey: "minecraft", estimateMin: 45 },
      { title: "Finish the camo challenge on one rifle", gameKey: "mw4", priority: 5 },
      { title: "Review last week's matches", gameKey: "cs2", status: "DONE" },
    ],
  },
  {
    id: "demo-account-friend",
    steamId: "demo-friend",
    displayName: "Demo Friend",
    tasks: [{ title: "Build a storage room", gameKey: "minecraft" }],
  },
] as const;

for (const { tasks, ...account } of players) {
  await db.account.upsert({ where: { id: account.id }, create: account, update: {} });
  await db.task.createMany({
    data: tasks.map((task, i) => ({
      id: `${account.id}-task-${i}`,
      accountId: account.id,
      ...task,
    })),
    skipDuplicates: true,
  });
}
console.log(`Demo data ready: ${players.length} accounts.`);
await db.$disconnect();
