import { createDb } from "@questline/db";
import { loadPack } from "./load";
import { PACK_VERSION } from "./graph";

// The owner connection: the app role may only read game data.
const db = createDb(process.env.DATABASE_URL);
try {
  const r = await loadPack(db);
  console.log(
    `GTA 6 completion pack ${PACK_VERSION}: ${r.nodes} nodes, ${r.edges} edges.` +
      (r.stale ? ` ${r.stale} older nodes kept for existing progress.` : ""),
  );
} finally {
  await db.$disconnect();
}
