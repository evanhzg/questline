import { createHmac, timingSafeEqual } from "node:crypto";

/** A signed, expiring token: `base64url(payload).base64url(hmac)`. Used for the cookie and the socket handshake. */
export interface SessionPayload {
  accountId: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (data: string, secret: string) => createHmac("sha256", secret).update(data).digest();

export function signSession(
  accountId: string,
  secret: string,
  ttlSeconds = 60 * 60 * 24 * 30,
  now = Date.now(),
): string {
  if (secret.length < 32) throw new Error("session secret must be at least 32 characters");
  const payload: SessionPayload = { accountId, exp: Math.floor(now / 1000) + ttlSeconds };
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(mac(body, secret))}`;
}

export function verifySession(
  token: string,
  secret: string,
  now = Date.now(),
): SessionPayload | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = mac(body, secret);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as SessionPayload;
    if (typeof payload.accountId !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp * 1000 <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Plugs straight into `createRealtime({ authenticate })`. */
export function tokenAuthenticator(secret: string) {
  return async (token: string): Promise<{ accountId: string } | null> => {
    const payload = verifySession(token, secret);
    return payload ? { accountId: payload.accountId } : null;
  };
}
