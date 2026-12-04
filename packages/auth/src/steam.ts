/**
 * Steam sign-in over OpenID 2.0, the same mechanism the tools hub uses, so one Steam ID
 * is one identity in both apps.
 *
 * Flow: redirect the browser to `steamLoginUrl`, Steam sends it back to `returnTo` with
 * `openid.*` parameters, and `verifySteamAssertion` asks Steam to confirm them.
 *
 * Anti-forgery: put a random `state` in `returnTo` (for example `/auth/callback?state=abc`),
 * keep the same value in a short-lived cookie, and compare them in the callback. This
 * module requires `return_to` to match exactly, so the state cannot be swapped.
 */

const STEAM_OPENID = "https://steamcommunity.com/openid/login";
const NS = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT = "http://specs.openid.net/auth/2.0/identifier_select";
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const REQUIRED_SIGNED = ["claimed_id", "identity", "return_to", "response_nonce", "op_endpoint"];

export function steamLoginUrl(options: { returnTo: string; realm: string }): string {
  const params = new URLSearchParams({
    "openid.ns": NS,
    "openid.mode": "checkid_setup",
    "openid.return_to": options.returnTo,
    "openid.realm": options.realm,
    "openid.identity": IDENTIFIER_SELECT,
    "openid.claimed_id": IDENTIFIER_SELECT,
  });
  return `${STEAM_OPENID}?${params.toString()}`;
}

export type SteamVerification = { ok: true; steamId: string } | { ok: false; reason: string };

export interface VerifyOptions {
  /** The exact `return_to` that was sent to Steam, state included. */
  returnTo: string;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export async function verifySteamAssertion(
  query: Record<string, string | undefined>,
  options: VerifyOptions,
): Promise<SteamVerification> {
  const get = (k: string) => query[`openid.${k}`];

  if (get("ns") !== NS) return { ok: false, reason: "wrong namespace" };
  if (get("mode") !== "id_res") return { ok: false, reason: "not a positive assertion" };
  if (get("op_endpoint") !== STEAM_OPENID) return { ok: false, reason: "wrong provider" };
  if (get("return_to") !== options.returnTo) return { ok: false, reason: "return_to mismatch" };

  const claimed = get("claimed_id");
  const match = claimed ? CLAIMED_ID.exec(claimed) : null;
  if (!match || get("identity") !== claimed) return { ok: false, reason: "bad identity" };

  const signed = (get("signed") ?? "").split(",");
  if (!REQUIRED_SIGNED.every((f) => signed.includes(f))) {
    return { ok: false, reason: "required fields not signed" };
  }
  if (!get("sig") || !get("response_nonce")) return { ok: false, reason: "missing signature" };

  // Steam checks the signature and the one-time nonce.
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith("openid.") && value !== undefined) body.set(key, value);
  }
  body.set("openid.mode", "check_authentication");

  let text: string;
  try {
    const res = await (options.fetch ?? fetch)(STEAM_OPENID, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
    });
    if (!res.ok) return { ok: false, reason: "Steam refused the check" };
    text = await res.text();
  } catch {
    return { ok: false, reason: "Steam unreachable" };
  }
  if (!/^is_valid:true\s*$/m.test(text)) return { ok: false, reason: "Steam says invalid" };

  return { ok: true, steamId: match[1]! };
}
