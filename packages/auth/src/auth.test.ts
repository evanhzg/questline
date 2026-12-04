import { describe, expect, it } from "vitest";
import {
  decideLogin,
  signSession,
  steamLoginUrl,
  tokenAuthenticator,
  verifySession,
  verifySteamAssertion,
} from "./index.js";

const RETURN_TO = "https://questline.example/auth/callback?state=abc";
const STEAM_ID = "76561198000000001";
const OP = "https://steamcommunity.com/openid/login";

const assertion = (over: Record<string, string> = {}): Record<string, string> => ({
  "openid.ns": "http://specs.openid.net/auth/2.0",
  "openid.mode": "id_res",
  "openid.op_endpoint": OP,
  "openid.claimed_id": `https://steamcommunity.com/openid/id/${STEAM_ID}`,
  "openid.identity": `https://steamcommunity.com/openid/id/${STEAM_ID}`,
  "openid.return_to": RETURN_TO,
  "openid.response_nonce": "2026-12-04T14:00:00Zabc",
  "openid.assoc_handle": "1234567890",
  "openid.signed": "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
  "openid.sig": "c2ln",
  ...over,
});

const steamSays = (text: string, ok = true): typeof fetch =>
  (async () => new Response(text, { status: ok ? 200 : 500 })) as typeof fetch;

describe("steam sign-in", () => {
  it("builds a login URL with the return address", () => {
    const url = new URL(steamLoginUrl({ returnTo: RETURN_TO, realm: "https://questline.example" }));
    expect(url.origin + url.pathname).toBe(OP);
    expect(url.searchParams.get("openid.return_to")).toBe(RETURN_TO);
    expect(url.searchParams.get("openid.mode")).toBe("checkid_setup");
  });

  it("accepts an assertion Steam confirms and returns the Steam ID", async () => {
    let posted = "";
    const f = (async (_u: string, init: RequestInit) => {
      posted = String(init.body);
      return new Response("ns:http://specs.openid.net/auth/2.0\nis_valid:true\n");
    }) as unknown as typeof fetch;
    const r = await verifySteamAssertion(assertion(), { returnTo: RETURN_TO, fetch: f });
    expect(r).toEqual({ ok: true, steamId: STEAM_ID });
    expect(posted).toContain("openid.mode=check_authentication");
  });

  it("rejects when Steam says the assertion is invalid", async () => {
    const r = await verifySteamAssertion(assertion(), {
      returnTo: RETURN_TO,
      fetch: steamSays("is_valid:false\n"),
    });
    expect(r.ok).toBe(false);
  });

  it("rejects a different return_to, so the state cannot be swapped", async () => {
    const r = await verifySteamAssertion(assertion({ "openid.return_to": RETURN_TO + "x" }), {
      returnTo: RETURN_TO,
      fetch: steamSays("is_valid:true\n"),
    });
    expect(r).toEqual({ ok: false, reason: "return_to mismatch" });
  });

  it("rejects an identity that is not a Steam profile, or does not match", async () => {
    const other = "https://evil.example/id/76561198000000001";
    for (const over of [
      { "openid.claimed_id": other, "openid.identity": other },
      { "openid.identity": "https://steamcommunity.com/openid/id/76561198000000002" },
    ]) {
      const r = await verifySteamAssertion(assertion(over), {
        returnTo: RETURN_TO,
        fetch: steamSays("is_valid:true\n"),
      });
      expect(r).toEqual({ ok: false, reason: "bad identity" });
    }
  });

  it("rejects an assertion that does not sign the identity fields", async () => {
    const r = await verifySteamAssertion(assertion({ "openid.signed": "op_endpoint,return_to" }), {
      returnTo: RETURN_TO,
      fetch: steamSays("is_valid:true\n"),
    });
    expect(r).toEqual({ ok: false, reason: "required fields not signed" });
  });

  it("fails closed when Steam is unreachable", async () => {
    const f = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    const r = await verifySteamAssertion(assertion(), { returnTo: RETURN_TO, fetch: f });
    expect(r).toEqual({ ok: false, reason: "Steam unreachable" });
  });
});

describe("session tokens", () => {
  const secret = "x".repeat(32);

  it("round-trips and plugs into the realtime gateway", async () => {
    const token = signSession("acc-1", secret);
    expect(verifySession(token, secret)?.accountId).toBe("acc-1");
    expect(await tokenAuthenticator(secret)(token)).toEqual({ accountId: "acc-1" });
  });

  it("rejects tampering, a wrong secret and expiry", () => {
    const token = signSession("acc-1", secret, 60, Date.now());
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ accountId: "acc-2", exp: 9999999999 })).toString(
      "base64url",
    );
    expect(verifySession(`${forged}.${sig}`, secret)).toBeNull();
    expect(verifySession(token, "y".repeat(32))).toBeNull();
    expect(verifySession(`${body}.${sig}.x`, secret)).toBeNull();
    expect(verifySession(token, secret, Date.now() + 61_000)).toBeNull();
  });

  it("refuses a short secret", () => {
    expect(() => signSession("a", "short")).toThrow();
  });
});

describe("invite-only policy", () => {
  const base = { steamId: STEAM_ID, ownerSteamId: "76561198999999999" };
  it("lets existing accounts in", () => {
    expect(decideLogin({ ...base, accountExists: true, inviteValid: false })).toBe("sign-in");
  });
  it("creates the owner's account on first sign-in", () => {
    expect(
      decideLogin({ steamId: "7", ownerSteamId: "7", accountExists: false, inviteValid: false }),
    ).toBe("create-owner");
  });
  it("creates a friend only with a valid invite", () => {
    expect(decideLogin({ ...base, accountExists: false, inviteValid: true })).toBe(
      "create-from-invite",
    );
    expect(decideLogin({ ...base, accountExists: false, inviteValid: false })).toBe("deny");
  });
  it("denies everyone when no owner is configured and there is no invite", () => {
    expect(
      decideLogin({
        steamId: "7",
        ownerSteamId: undefined,
        accountExists: false,
        inviteValid: false,
      }),
    ).toBe("deny");
  });
});
