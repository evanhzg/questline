import { randomBytes } from "node:crypto";
import { asAccount, createDb } from "@questline/db";
import { hashToken } from "../lib/usage";

/** Usage: pnpm --filter @questline/web device-token <accountId> <label>. Prints the token once; only its hash is stored. */
const [accountId, label] = process.argv.slice(2);
if (!accountId || !label) {
  console.error("Usage: device-token <accountId> <label>");
  process.exit(1);
}
const db = createDb();
const token = `qld_${randomBytes(32).toString("base64url")}`;
await asAccount(db, accountId, (tx) =>
  tx.device.create({
    data: { accountId, kind: "DESKTOP_AGENT", label, tokenHash: hashToken(token) },
  }),
);
console.log(`Token for "${label}" (shown once, store it as a secret):\n${token}`);
await db.$disconnect();
