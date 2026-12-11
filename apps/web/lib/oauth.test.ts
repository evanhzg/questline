import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import {
  authorizationServerMetadata,
  AuthorizePageError,
  consentTicket,
  disconnect,
  issueCode,
  listConnections,
  OAuthError,
  privateAddress,
  protectedResourceMetadata,
  readAuthorize,
  readTicket,
  redirectAllowed,
  registerClient,
  resolveClient,
  revokeToken,
  token,
  validRedirect,
} from "./oauth";

process.env.APP_URL = "https://questline.test";
process.env.SESSION_SECRET ??= "test-secret-for-oauth";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const verifier = "v".repeat(20) + "-verifier-" + "x".repeat(20);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const authorize = (clientId: string, extra: Record<string, string> = {}) =>
  new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLAUDE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "s1",
    resource: "https://questline.test/mcp",
    scope: "questline",
    ...extra,
  });

describe("discovery", () => {
  it("points the MCP server at this authorization server, PKCE S256 and metadata documents", () => {
    expect(protectedResourceMetadata()).toMatchObject({
      resource: "https://questline.test/mcp",
      authorization_servers: ["https://questline.test"],
    });
    expect(authorizationServerMetadata()).toMatchObject({
      issuer: "https://questline.test",
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
    });
  });
});

describe("clients", () => {
  it("registers without storing anything, and refuses a changed client id", async () => {
    const c = registerClient({ client_name: "Claude", redirect_uris: [CLAUDE] });
    expect(c.client_id).toMatch(/^qlc_/);
    expect(await resolveClient(c.clientId)).toMatchObject({
      name: "Claude",
      redirectUris: [CLAUDE],
    });
    const forged = c.clientId.replace(/\.[\w-]+$/, ".AAAA");
    expect(await resolveClient(forged)).toBeNull();
    expect(() => registerClient({ redirect_uris: ["http://evil.test/cb"] })).toThrow(OAuthError);
    expect(() =>
      registerClient({
        redirect_uris: [CLAUDE],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    ).toThrow(/public clients/);
  });

  it("accepts https and loopback callbacks, a loopback on any port", () => {
    expect(validRedirect(CLAUDE)).toBe(true);
    expect(validRedirect("http://localhost:3118/callback")).toBe(true);
    expect(validRedirect("http://claude.ai/cb")).toBe(false);
    expect(validRedirect("https://a.test/cb#x")).toBe(false);
    const cli = { clientId: "x", name: "CLI", redirectUris: ["http://localhost/callback"] };
    expect(redirectAllowed(cli, "http://localhost:51234/callback")).toBe(true);
    expect(redirectAllowed(cli, "http://localhost:51234/other")).toBe(false);
  });

  it("reads a client metadata document from a public address only, and checks its id", async () => {
    const url = "https://93.184.215.14/oauth/client.json";
    const doc = (body: object) => (async () => new Response(JSON.stringify(body))) as typeof fetch;
    expect(
      await resolveClient(
        url,
        doc({ client_id: url, client_name: "Claude", redirect_uris: [CLAUDE] }),
      ),
    ).toMatchObject({ name: "Claude" });
    const other = "https://93.184.215.15/oauth/client.json";
    expect(await resolveClient(other, doc({ client_id: url, redirect_uris: [CLAUDE] }))).toBeNull();
    expect(await resolveClient("https://127.0.0.1/c.json", doc({}))).toBeNull();
    expect(
      ["10.0.0.1", "192.168.1.2", "169.254.169.254", "::1", "fd00::1"].every(privateAddress),
    ).toBe(true);
    expect(privateAddress("93.184.215.14")).toBe(false);
  });
});

describe("the authorization request", () => {
  const client = registerClient({ client_name: "Claude", redirect_uris: [CLAUDE] }).clientId;
  it("keeps errors on the page until the callback is trusted", async () => {
    await expect(readAuthorize(authorize("qlc_nope"))).rejects.toThrow(AuthorizePageError);
    await expect(
      readAuthorize(authorize(client, { redirect_uri: "https://evil.test/cb" })),
    ).rejects.toThrow(AuthorizePageError);
    const plain = readAuthorize(authorize(client, { code_challenge_method: "plain" }));
    await expect(plain).rejects.toMatchObject({ code: "invalid_request", redirectUri: CLAUDE });
    await expect(
      readAuthorize(authorize(client, { resource: "https://other.test/mcp" })),
    ).rejects.toMatchObject({ code: "invalid_target" });
  });
  it("binds the consent form to the person and ten minutes", () => {
    const t = consentTicket("acc1", authorize(client), 1000);
    expect(readTicket(t, "acc1", 2000)?.get("state")).toBe("s1");
    expect(readTicket(t, "acc2", 2000)).toBeNull();
    expect(readTicket(t, "acc1", 1000 + 600_001)).toBeNull();
    expect(readTicket(t.replace(/.$/, "A"), "acc1", 2000)).toBeNull();
  });
});

// The code and token flow needs a migrated Postgres, like the other account tests.
describe.skipIf(!process.env.DATABASE_URL)("codes and tokens against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `oauth-${Date.now()}`;
  let a = "";
  let b = "";
  const client = registerClient({ client_name: "Claude", redirect_uris: [CLAUDE] }).clientId;
  const form = (o: Record<string, string>) => new URLSearchParams(o);

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    a = (await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } })).id;
    b = (await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } })).id;
  });
  afterAll(async () => {
    await admin.oAuthGrant.deleteMany({ where: { accountId: { in: [a, b] } } });
    await admin.account.deleteMany({ where: { id: { in: [a, b] } } });
    await Promise.all([db.$disconnect(), admin.$disconnect()]);
  });

  it("trades a code once, with its PKCE verifier, then rotates refresh tokens", async () => {
    const r = await readAuthorize(authorize(client));
    const code = await issueCode(db, a, r);
    const exchange = (v: string) =>
      token(
        db,
        form({
          grant_type: "authorization_code",
          code,
          code_verifier: v,
          client_id: client,
          redirect_uri: CLAUDE,
        }),
      );
    await expect(exchange("w".repeat(50))).rejects.toMatchObject({ code: "invalid_grant" });
    const t1 = await exchange(verifier);
    expect(t1).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "questline" });
    expect(t1.access_token).toMatch(/^qla_/);
    await expect(exchange(verifier)).rejects.toMatchObject({ code: "invalid_grant" });

    const row = await admin.oAuthGrant.findFirstOrThrow({ where: { accountId: a } });
    expect(row.accessHash).not.toContain(t1.access_token);
    expect(row.resource).toBe("https://questline.test/mcp");

    const t2 = await token(
      db,
      form({ grant_type: "refresh_token", refresh_token: t1.refresh_token }),
    );
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    // The old refresh token used again: someone copied it, so the connection ends.
    await expect(
      token(db, form({ grant_type: "refresh_token", refresh_token: t1.refresh_token })),
    ).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(
      token(db, form({ grant_type: "refresh_token", refresh_token: t2.refresh_token })),
    ).rejects.toMatchObject({ code: "invalid_grant" });
  });

  it("lists and disconnects apps per account only", async () => {
    const code = await issueCode(db, a, await readAuthorize(authorize(client)));
    const t = await token(
      db,
      form({ grant_type: "authorization_code", code, code_verifier: verifier }),
    );
    const mine = await listConnections(db, a);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ clientName: "Claude", scope: "questline" });
    expect(await listConnections(db, b)).toHaveLength(0);
    expect(await disconnect(db, b, mine[0]!.id)).toBe(false);
    await revokeToken(db, t.access_token);
    expect(await listConnections(db, a)).toHaveLength(0);
  });

  it("refuses an expired code and a token for another resource", async () => {
    const r = await readAuthorize(authorize(client, { scope: "questline:read" }));
    expect(r.scope).toBe("questline:read");
    const code = await issueCode(db, b, r, new Date(Date.now() - 10 * 60_000));
    await expect(
      token(db, form({ grant_type: "authorization_code", code, code_verifier: verifier })),
    ).rejects.toThrow(/expired/);
    await expect(
      token(
        db,
        form({ grant_type: "refresh_token", refresh_token: "x", resource: "https://x.test" }),
      ),
    ).rejects.toMatchObject({ code: "invalid_target" });
  });
});
