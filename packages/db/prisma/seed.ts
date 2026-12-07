import { createDb } from "../src/index";

/** The games Questline knows. Safe on any database, including the live one: existing rows are left alone. */
const games = [
  { key: "mw4", name: "Modern Warfare 4" },
  { key: "minecraft", name: "Minecraft" },
  { key: "cs2", name: "Counter-Strike 2" },
];

// The owner connection: the app role may only read game data.
const db = createDb(process.env.DATABASE_URL);
const { count } = await db.game.createMany({ data: games, skipDuplicates: true });
console.log(`Games: ${count} added, ${games.length - count} already there.`);
await db.$disconnect();
