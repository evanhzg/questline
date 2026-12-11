import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { asAccount, findDevice, findOAuthGrant, type Db } from "@questline/db";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new token. Shown once; only its hash is stored. */
export const newToken = () => `qlt_${randomBytes(32).toString("base64url")}`;

export interface Caller {
  accountId: string;
  deviceId: string;
  /** The AI run this call belongs to, when the runner sends one. */
  runId: string | null;
  /** An app connected with OAuth and only allowed to read (scope questline:read, 7.6). */
  readOnly?: boolean;
}

export type AuthResult =
  | { ok: true; caller: Caller }
  | { ok: false; status: 400 | 401; message: string; badToken?: boolean };

/** Questline's address, as the web app's OAuth server names it (apps/web/lib/oauth.ts). */
const issuer = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
/** The one resource OAuth tokens may be for (RFC 8707): this server. */
export const resourceUrl = () => `${issuer()}/mcp`;

/**
 * The 401 challenge: where an MCP client such as the Claude app finds how to sign in (RFC 9728), and the
 * scope to ask for.
 */
export const challenge = (badToken = false) =>
  `Bearer resource_metadata="${issuer()}/.well-known/oauth-protected-resource/mcp", scope="questline"` +
  (badToken ? ', error="invalid_token"' : "");

/** An access token from the OAuth server (7.6): live, not revoked, made for this server. */
async function oauthCaller(db: Db, token: string): Promise<AuthResult> {
  const hash = hashToken(token);
  const grant = await findOAuthGrant(db, hash);
  const now = new Date();
  if (
    !grant ||
    grant.accessHash !== hash ||
    grant.revokedAt ||
    !grant.accessExpiresAt ||
    grant.accessExpiresAt <= now ||
    grant.resource !== resourceUrl()
  )
    return { ok: false, status: 401, message: "Invalid or expired token", badToken: true };
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > 60_000) {
    await asAccount(db, grant.accountId, (tx) =>
      tx.oAuthGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } }),
    );
  }
  return {
    ok: true,
    caller: {
      accountId: grant.accountId,
      deviceId: grant.id,
      runId: null,
      readOnly: grant.scope === "questline:read",
    },
  };
}

/** Every call belongs to one account, found from a device token. Nothing else decides whose data a tool can see. */
export async function authenticate(db: Db, req: IncomingMessage): Promise<AuthResult> {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
  if (!match) return { ok: false, status: 401, message: "Missing bearer token" };
  // Connected apps carry no AI run: a run header with one is refused below like an unknown run.
  if (match[1]!.startsWith("qla_")) {
    const r = await oauthCaller(db, match[1]!);
    if (r.ok && req.headers["x-questline-run"])
      return { ok: false, status: 400, message: "Unknown AI run" };
    return r;
  }

  const device = await findDevice(db, hashToken(match[1]!));
  if (!device || device.kind !== "AI_CLIENT")
    return { ok: false, status: 401, message: "Invalid token", badToken: true };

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
