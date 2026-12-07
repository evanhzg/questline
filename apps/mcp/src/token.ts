import { asAccount, createDb } from "@questline/db";
import { hashToken, newToken } from "./auth.js";

/** Usage: pnpm --filter @questline/mcp token <accountId> <label>. Prints the token once; only its hash is stored. */
const [accountId, label] = process.argv.slice(2);
if (!accountId || !label) {
  console.error("Usage: token <accountId> <label>");
  process.exit(1);
}

const db = createDb();
const token = newToken();
await asAccount(db, accountId, (tx) =>
  tx.device.create({
    data: { accountId, kind: "AI_CLIENT", label, tokenHash: hashToken(token) },
  }),
);
console.log(`Token for "${label}" (shown once, store it as a secret):\n${token}`);
await db.$disconnect();
