// Fetching a calendar link someone pasted, from the server. Anyone with an account can paste one, so the
// fetch must not reach the server's own network: every address a name resolves to is checked, and the
// connection goes to the checked address, on every redirect.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

export class FeedError extends Error {}

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}

/** True for an address on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !PRIVATE.check(ip, "ipv4");
  if (family !== 6) return false;
  // An IPv4 address written as IPv6 (::ffff:10.0.0.1) is checked as IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPublicAddress(mapped[1]!);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (hex) {
    const n = (parseInt(hex[1]!, 16) << 16) | parseInt(hex[2]!, 16);
    return isPublicAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
  }
  return !PRIVATE.check(ip, "ipv6");
}

/**
 * The link as Questline keeps it: webcal:// becomes https://, and only http and https on the default
 * ports are allowed, without a user name or password.
 */
export function normalizeFeedUrl(input: string, anyPort = false): string {
  const raw = input.trim().replace(/^webcals?:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FeedError("This is not a link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new FeedError("The link must start with https://, http:// or webcal://.");
  }
  if (url.username || url.password) throw new FeedError("Links with a password are not supported.");
  if (!anyPort && url.port && url.port !== "443" && url.port !== "80") {
    throw new FeedError("The link must use the standard web port.");
  }
  if (raw.length > 2000) throw new FeedError("The link is too long.");
  url.hash = "";
  return url.toString();
}

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Tests only: let the fetch reach this machine. */
  allowPrivate?: boolean;
}

const DEFAULTS = { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 3 };

/** Resolves like dns.lookup, but fails if any address is not public. */
const guardedLookup =
  (allowPrivate: boolean): LookupFunction =>
  (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, "", 0);
      const list = addresses as LookupAddress[];
      const bad = list.find((a) => !allowPrivate && !isPublicAddress(a.address));
      if (!list.length || bad) {
        const e = new FeedError("This link points to a private network.");
        return callback(e as NodeJS.ErrnoException, "", 0);
      }
      if (options.all)
        return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
      callback(null, list[0]!.address, list[0]!.family);
    });
  };

function decoded(res: http.IncomingMessage): Readable {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(createGunzip());
  if (enc === "deflate") return res.pipe(createInflate());
  if (enc === "br") return res.pipe(createBrotliDecompress());
  return res;
}

function once(
  url: URL,
  o: Required<FetchOptions>,
): Promise<{ redirect: string } | { body: string }> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // A literal address skips the lookup, so it is checked here.
    if (isIP(host) && !o.allowPrivate && !isPublicAddress(host)) {
      return reject(new FeedError("This link points to a private network."));
    }
    const get = url.protocol === "https:" ? https.get : http.get;
    const req = get(
      url,
      {
        lookup: guardedLookup(o.allowPrivate),
        timeout: o.timeoutMs,
        headers: {
          Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
          "Accept-Encoding": "gzip, deflate, br",
          "User-Agent": "Questline calendar reader",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: new URL(res.headers.location, url).toString() });
        }
        if (status === 401 || status === 403) {
          res.resume();
          return reject(
            new FeedError("The calendar refused the link: it may be private or revoked."),
          );
        }
        if (status === 404 || status === 410) {
          res.resume();
          return reject(new FeedError("Nothing is at this link any more."));
        }
        if (status !== 200) {
          res.resume();
          return reject(new FeedError(`The calendar answered ${status}.`));
        }
        const length = Number(res.headers["content-length"] ?? 0);
        if (length > o.maxBytes) {
          res.destroy();
          return reject(new FeedError("The calendar is too large (over 5 MB)."));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const body = decoded(res);
        body.on("data", (c: Buffer) => {
          size += c.length;
          if (size > o.maxBytes) {
            req.destroy();
            body.destroy();
            reject(new FeedError("The calendar is too large (over 5 MB)."));
          } else chunks.push(c);
        });
        body.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8") }));
        body.on("error", () => reject(new FeedError("The calendar's answer could not be read.")));
      },
    );
    req.on("timeout", () => req.destroy(new FeedError("The calendar took too long to answer.")));
    req.on("error", (e) => {
      if (e instanceof FeedError) return reject(e);
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
        return reject(new FeedError("No server answers to this link's name."));
      }
      reject(new FeedError("The calendar could not be reached."));
    });
  });
}

/** The text of the calendar at `link`, which must already be normalized. */
export async function fetchFeed(link: string, options: FetchOptions = {}): Promise<string> {
  const o = { ...DEFAULTS, allowPrivate: false, ...options };
  let url = new URL(link);
  for (let hop = 0; hop <= o.maxRedirects; hop++) {
    const r = await once(url, o);
    if ("body" in r) {
      if (!r.body.includes("BEGIN:VCALENDAR")) {
        throw new FeedError("This link does not give a calendar (no iCalendar data).");
      }
      return r.body;
    }
    url = new URL(normalizeFeedUrl(r.redirect, o.allowPrivate));
  }
  throw new FeedError("The link redirects too many times.");
}
