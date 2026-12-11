import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { asAccount, findOAuthGrant, type Db } from "@questline/db";

/**
 * Questline as a connector in the Claude app (7.6): an OAuth 2.1 authorization server for the MCP server,
 * as the MCP authorization spec asks (2025-06-18 to 2026-07-28): protected resource metadata (RFC 9728),
 * server metadata (RFC 8414), PKCE S256 only, the `resource` parameter (RFC 8707), Client ID Metadata
 * Documents and dynamic registration (RFC 7591), and refresh tokens rotated on every use.
 *
 * Tokens reach only the account that allowed them, and only the MCP server. Only hashes are stored.
 */

export const ACCESS_TTL_S = 3600;
export const REFRESH_DAYS = 30;
export const CODE_TTL_MS = 5 * 60_000;
/** Who may connect (owner's choice): every member, to their own data. */
export const OWNER_ONLY = false;
/** What a connected app may do (owner's choice): read, and suggest changes by the autonomy levels. */
export const SCOPE = "questline";
export const READ_SCOPE = "questline:read";
export const SCOPES = [SCOPE, READ_SCOPE] as const;

const DAY_MS = 86_400_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return createHash("sha256").update(`questline oauth\n${s}`).digest();
};
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");
const sameText = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const issuer = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
/** The MCP server's address: the one resource these tokens are for. */
export const resourceUrl = () => `${issuer()}/mcp`;

export class OAuthError extends Error {
  /** Set once the callback is trusted: the error goes back to it. */
  redirectUri?: string;
  state?: string | null;
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

// ---------- Metadata ----------

export const protectedResourceMetadata = () => ({
  resource: resourceUrl(),
  authorization_servers: [issuer()],
  scopes_supported: [...SCOPES],
  bearer_methods_supported: ["header"],
  resource_name: "Questline",
});

export const authorizationServerMetadata = () => ({
  issuer: issuer(),
  authorization_endpoint: `${issuer()}/oauth/authorize`,
  token_endpoint: `${issuer()}/oauth/token`,
  registration_endpoint: `${issuer()}/oauth/register`,
  revocation_endpoint: `${issuer()}/oauth/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  scopes_supported: [...SCOPES],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

// ---------- Clients ----------

export interface Client {
  clientId: string;
  name: string;
  redirectUris: string[];
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https anywhere, or http on this machine's loopback (a CLI's local callback). */
export function validRedirect(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && LOOPBACK.has(u.hostname);
}

/** Exact match, except a loopback callback's port, which a CLI picks at random (RFC 8252). */
export function redirectAllowed(client: Client, uri: string): boolean {
  if (client.redirectUris.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname)) return false;
  return client.redirectUris.some((r) => {
    const v = new URL(r);
    return v.protocol === "http:" && v.hostname === u.hostname && v.pathname === u.pathname;
  });
}

const cleanName = (n: unknown, fallback: string) =>
  typeof n === "string" && n.trim()
    ? n
        .trim()
        .replace(/[\u0000-\u001f]/g, "")
        .slice(0, 80)
    : fallback;

/**
 * Dynamic registration (RFC 7591) with nothing stored: the client id carries the client's name and
 * callbacks, signed, so only this server can have made it.
 */
export function registerClient(body: unknown): Client & Record<string, unknown> {
  const b = (body ?? {}) as Record<string, unknown>;
  const uris = b.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > 10 ||
    !uris.every((u) => typeof u === "string" && u.length <= 500 && validRedirect(u))
  )
    throw new OAuthError(
      "invalid_redirect_uri",
      "redirect_uris must be https, or http on localhost",
    );
  const method = b.token_endpoint_auth_method;
  if (method !== undefined && method !== "none")
    throw new OAuthError(
      "invalid_client_metadata",
      "Only public clients (token_endpoint_auth_method none)",
    );
  const name = cleanName(b.client_name, "An MCP client");
  const payload = b64(JSON.stringify({ n: name, r: uris }));
  const clientId = `qlc_${payload}.${sign(payload)}`;
  return {
    clientId,
    name,
    redirectUris: uris as string[],
    client_id: clientId,
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

function registeredClient(clientId: string): Client | null {
  const m = /^qlc_([\w-]+)\.([\w-]+)$/.exec(clientId);
  if (!m || !sameText(sign(m[1]!), m[2]!)) return null;
  try {
    const { n, r } = JSON.parse(Buffer.from(m[1]!, "base64url").toString()) as {
      n: string;
      r: string[];
    };
    return { clientId, name: n, redirectUris: r };
  } catch {
    return null;
  }
}

/** True for addresses that must never be fetched: this machine, private networks, link-local. */
export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("::ffff:")) return privateAddress(v.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb)/.test(v);
  }
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return true;
  const [a, b] = p as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

const cimdCache = new Map<string, { client: Client; until: number }>();

/**
 * A Client ID Metadata Document: the client id is an https URL whose JSON names the client and its
 * callbacks. Fetched with care, since the URL comes from outside: public addresses only, no redirects,
 * a short time and a small size, and cached for an hour.
 */
async function metadataClient(clientId: string, fetcher: typeof fetch): Promise<Client | null> {
  const hit = cimdCache.get(clientId);
  if (hit && hit.until > Date.now()) return hit.client;
  let u: URL;
  try {
    u = new URL(clientId);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.pathname === "/" || u.username || u.hash || u.port) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length || addresses.some(privateAddress)) return null;
  const res = await fetcher(clientId, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: { accept: "application/json" },
  }).catch(() => null);
  if (!res?.ok) return null;
  const text = await res.text().catch(() => "");
  if (text.length > 64_000) return null;
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const uris = doc.redirect_uris;
  if (
    doc.client_id !== clientId ||
    !Array.isArray(uris) ||
    !uris.length ||
    !uris.every((r) => typeof r === "string" && validRedirect(r))
  )
    return null;
  const client = {
    clientId,
    name: cleanName(doc.client_name, u.hostname),
    redirectUris: uris as string[],
  };
  cimdCache.set(clientId, { client, until: Date.now() + 3_600_000 });
  return client;
}

export async function resolveClient(
  clientId: string | null,
  fetcher: typeof fetch = fetch,
): Promise<Client | null> {
  if (!clientId || clientId.length > 4000) return null;
  if (clientId.startsWith("qlc_")) return registeredClient(clientId);
  if (clientId.startsWith("https://")) return metadataClient(clientId, fetcher);
  return null;
}

// ---------- Authorization ----------

export interface AuthRequest {
  client: Client;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  scope: string;
  resource: string;
}

/** Problems found before the callback is trusted: shown on the page, never sent to the callback. */
export class AuthorizePageError extends Error {}

const grantedScope = (requested: string | null) =>
  (requested ?? "").split(/\s+/).includes(SCOPE) || !requested ? SCOPE : READ_SCOPE;

/**
 * Checks an authorization request. Throws AuthorizePageError while the client or its callback are not
 * known; once they are, problems are OAuthErrors, sent back to the callback.
 */
export async function readAuthorize(
  q: URLSearchParams,
  fetcher: typeof fetch = fetch,
): Promise<AuthRequest> {
  const client = await resolveClient(q.get("client_id"), fetcher);
  if (!client) throw new AuthorizePageError("This app is not known to Questline.");
  const redirectUri = q.get("redirect_uri") ?? client.redirectUris[0] ?? "";
  if (!redirectAllowed(client, redirectUri))
    throw new AuthorizePageError("This app asked to return to an address it did not register.");
  try {
    return checkAuthorize(q, client, redirectUri);
  } catch (e) {
    if (e instanceof OAuthError) Object.assign(e, { redirectUri, state: q.get("state") });
    throw e;
  }
}

function checkAuthorize(q: URLSearchParams, client: Client, redirectUri: string): AuthRequest {
  if (q.get("response_type") !== "code")
    throw new OAuthError("unsupported_response_type", "Only response_type=code");
  const challenge = q.get("code_challenge") ?? "";
  if (q.get("code_challenge_method") !== "S256" || !/^[\w-]{43,128}$/.test(challenge))
    throw new OAuthError("invalid_request", "PKCE with S256 is required");
  const resource = q.get("resource") ?? resourceUrl();
  if (resource.replace(/\/+$/, "") !== resourceUrl())
    throw new OAuthError("invalid_target", "Tokens are for this Questline's MCP server only");
  const scope = q.get("scope");
  if (scope && !scope.split(/\s+/).some((s) => (SCOPES as readonly string[]).includes(s)))
    throw new OAuthError("invalid_scope", `Scopes: ${SCOPES.join(", ")}`);
  return {
    client,
    redirectUri,
    state: q.get("state"),
    codeChallenge: challenge,
    scope: grantedScope(scope),
    resource: resourceUrl(),
  };
}

/** Where the browser goes back to, with the answer (and `iss`, RFC 9207). */
export function callbackUrl(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: issuer() }))
    if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * The consent form carries the request, signed for this account and ten minutes, so the Allow button
 * cannot be forged by another site or replayed for another person.
 */
export function consentTicket(accountId: string, q: URLSearchParams, now = Date.now()): string {
  const payload = b64(JSON.stringify({ a: accountId, q: q.toString(), e: now + 600_000 }));
  return `${payload}.${sign(payload)}`;
}

export function readTicket(
  ticket: string,
  accountId: string,
  now = Date.now(),
): URLSearchParams | null {
  const [payload, mac] = ticket.split(".");
  if (!payload || !mac || !sameText(sign(payload), mac)) return null;
  const t = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
    a: string;
    q: string;
    e: number;
  };
  return t.a === accountId && t.e > now ? new URLSearchParams(t.q) : null;
}

/** The person allowed the app: a code for it, valid five minutes, once. */
export async function issueCode(
  db: Db,
  accountId: string,
  r: AuthRequest,
  now = new Date(),
): Promise<string> {
  const code = `qlo_${randomBytes(32).toString("base64url")}`;
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { isOwner: true },
    });
    if (OWNER_ONLY && !a.isOwner)
      throw new OAuthError("access_denied", "Only the owner can connect apps", 403);
    // Connecting the same app again replaces its earlier connection.
    await tx.oAuthGrant.updateMany({
      where: { accountId, clientId: r.client.clientId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.oAuthGrant.create({
      data: {
        accountId,
        clientId: r.client.clientId,
        clientName: r.client.name,
        redirectUri: r.redirectUri,
        scope: r.scope,
        resource: r.resource,
        codeHash: sha(code),
        codeChallenge: r.codeChallenge,
        codeExpiresAt: new Date(now.getTime() + CODE_TTL_MS),
      },
    });
  });
  return code;
}

// ---------- Tokens ----------

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

const invalidGrant = (why: string) => new OAuthError("invalid_grant", why);

async function rotate(
  db: Db,
  grant: { id: string; accountId: string; scope: string; refreshHash: string | null },
  now: Date,
): Promise<TokenResponse> {
  const access = `qla_${randomBytes(32).toString("base64url")}`;
  const refresh = `qlr_${randomBytes(32).toString("base64url")}`;
  await asAccount(db, grant.accountId, (tx) =>
    tx.oAuthGrant.update({
      where: { id: grant.id },
      data: {
        codeHash: null,
        codeChallenge: null,
        codeExpiresAt: null,
        accessHash: sha(access),
        accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_S * 1000),
        oldRefreshHash: grant.refreshHash,
        refreshHash: sha(refresh),
        refreshExpiresAt: new Date(now.getTime() + REFRESH_DAYS * DAY_MS),
        lastUsedAt: now,
      },
    }),
  );
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_S,
    refresh_token: refresh,
    scope: grant.scope,
  };
}

const checkResource = (resource: string | null) => {
  if (resource && resource.replace(/\/+$/, "") !== resourceUrl())
    throw new OAuthError("invalid_target", "Tokens are for this Questline's MCP server only");
};

/** The token endpoint: a code (with its PKCE verifier) or a refresh token, for new tokens. */
export async function token(db: Db, form: URLSearchParams, now = new Date()) {
  const grantType = form.get("grant_type");
  const clientId = form.get("client_id");
  checkResource(form.get("resource"));
  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const grant = code.startsWith("qlo_") ? await findOAuthGrant(db, sha(code)) : null;
    if (!grant || grant.codeHash !== sha(code) || grant.revokedAt)
      throw invalidGrant("Unknown or used code");
    if (!grant.codeExpiresAt || grant.codeExpiresAt <= now) throw invalidGrant("Code expired");
    if (clientId && clientId !== grant.clientId) throw invalidGrant("Code is for another client");
    if (form.get("redirect_uri") && form.get("redirect_uri") !== grant.redirectUri)
      throw invalidGrant("redirect_uri does not match");
    const verifier = form.get("code_verifier") ?? "";
    if (
      !/^[\w.~-]{43,128}$/.test(verifier) ||
      !sameText(b64(createHash("sha256").update(verifier).digest()), grant.codeChallenge ?? "")
    )
      throw invalidGrant("PKCE verification failed");
    return rotate(db, { ...grant, refreshHash: null }, now);
  }
  if (grantType === "refresh_token") {
    const refresh = form.get("refresh_token") ?? "";
    const hash = sha(refresh);
    const grant = refresh.startsWith("qlr_") ? await findOAuthGrant(db, hash) : null;
    if (!grant || grant.revokedAt) throw invalidGrant("Unknown refresh token");
    if (grant.oldRefreshHash === hash) {
      // A refresh token used twice was copied: end the connection (OAuth 2.1, 4.3.1).
      await asAccount(db, grant.accountId, (tx) =>
        tx.oAuthGrant.update({ where: { id: grant.id }, data: { revokedAt: now } }),
      );
      throw invalidGrant("Refresh token already used");
    }
    if (grant.refreshHash !== hash || !grant.refreshExpiresAt || grant.refreshExpiresAt <= now)
      throw invalidGrant("Refresh token expired");
    if (clientId && clientId !== grant.clientId) throw invalidGrant("Token is for another client");
    return rotate(db, grant, now);
  }
  throw new OAuthError(
    "unsupported_grant_type",
    "grant_type is authorization_code or refresh_token",
  );
}

/** Revocation (RFC 7009): ends the connection a token belongs to. Unknown tokens are fine. */
export async function revokeToken(db: Db, tokenValue: string, now = new Date()) {
  if (!/^ql[ar]_/.test(tokenValue)) return;
  const grant = await findOAuthGrant(db, sha(tokenValue));
  if (!grant || grant.revokedAt) return;
  await asAccount(db, grant.accountId, (tx) =>
    tx.oAuthGrant.update({ where: { id: grant.id }, data: { revokedAt: now } }),
  );
}

// ---------- Connected apps on /settings ----------

export const listConnections = (db: Db, accountId: string) =>
  asAccount(db, accountId, (tx) =>
    tx.oAuthGrant.findMany({
      where: { accountId, revokedAt: null, refreshHash: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true, clientName: true, scope: true, createdAt: true, lastUsedAt: true },
    }),
  );

export async function disconnect(db: Db, accountId: string, id: string, now = new Date()) {
  const { count } = await asAccount(db, accountId, (tx) =>
    tx.oAuthGrant.updateMany({
      where: { id, accountId, revokedAt: null },
      data: { revokedAt: now },
    }),
  );
  return count === 1;
}
