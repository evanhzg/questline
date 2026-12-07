import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { asAccount, findDevice, type Db } from "@questline/db";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new token. Shown once; only its hash is stored. */
export const newToken = () => `qlt_${randomBytes(32).toString("base64url")}`;

export interface Caller {
  accountId: string;
  deviceId: string;
  /** The AI run this call belongs to, when the runner sends one. */
  runId: string | null;
}

export type AuthResult =
  { ok: true; caller: Caller } | { ok: false; status: 400 | 401; message: string };

/** Every call belongs to one account, found from a device token. Nothing else decides whose data a tool can see. */
export async function authenticate(db: Db, req: IncomingMessage): Promise<AuthResult> {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
  if (!match) return { ok: false, status: 401, message: "Missing bearer token" };

  const device = await findDevice(db, hashToken(match[1]!));
  if (!device || device.kind !== "AI_CLIENT")
    return { ok: false, status: 401, message: "Invalid token" };

  if (!device.lastSeen || Date.now() - device.lastSeen.getTime() > 60_000) {
    await asAccount(db, device.accountId, (tx) =>
      tx.device.update({ where: { id: device.id }, data: { lastSeen: new Date() } }),
    );
  }

  const header = req.headers["x-questline-run"];
  const runId = Array.isArray(header) ? header[0] : header;
  if (runId) {
    const run = await asAccount(db, device.accountId, (tx) =>
      tx.aiRun.findFirst({
        where: { id: runId, accountId: device.accountId },
        select: { id: true },
      }),
    );
    if (!run) return { ok: false, status: 400, message: "Unknown AI run" };
  }
  return {
    ok: true,
    caller: { accountId: device.accountId, deviceId: device.id, runId: runId ?? null },
  };
}
