import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FeedError, fetchFeed, isPublicAddress, normalizeFeedUrl } from "./fetch";

describe("addresses", () => {
  it("allows the public internet only", () => {
    for (const ip of ["8.8.8.8", "142.250.75.238", "2a00:1450:4007:80e::200e", "::ffff:8.8.8.8"]) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "64:ff9b::a00:1",
      "not an ip",
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe("links", () => {
  it("turns webcal into https and drops the fragment", () => {
    expect(normalizeFeedUrl(" webcal://example.com/cal.ics#x ")).toBe(
      "https://example.com/cal.ics",
    );
    expect(
      normalizeFeedUrl("https://calendar.google.com/calendar/ical/a%40b/private-x/basic.ics"),
    ).toBe("https://calendar.google.com/calendar/ical/a%40b/private-x/basic.ics");
  });

  it("refuses other schemes, passwords and odd ports", () => {
    for (const bad of [
      "ftp://example.com/c.ics",
      "file:///etc/passwd",
      "https://u:p@example.com/c.ics",
      "https://example.com:8443/c.ics",
      "nope",
    ]) {
      expect(() => normalizeFeedUrl(bad), bad).toThrow(FeedError);
    }
  });
});

describe("fetching", () => {
  const ICS = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = req.url ?? "/";
      if (path === "/cal.ics") return res.end(ICS);
      if (path === "/gzip.ics") {
        res.setHeader("Content-Encoding", "gzip");
        return res.end(gzipSync(ICS));
      }
      if (path === "/moved") {
        res.statusCode = 302;
        res.setHeader("Location", "/cal.ics");
        return res.end();
      }
      if (path === "/loop") {
        res.statusCode = 302;
        res.setHeader("Location", "/loop");
        return res.end();
      }
      if (path === "/html") return res.end("<html>Sign in</html>");
      if (path === "/big") return res.end("BEGIN:VCALENDAR\r\n" + "x".repeat(2048));
      if (path === "/private") {
        res.statusCode = 403;
        return res.end();
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const test = { allowPrivate: true };

  it("refuses this machine, by address and by name", async () => {
    await expect(fetchFeed(`${base}/cal.ics`)).rejects.toThrow(/private network/);
    const port = (server.address() as AddressInfo).port;
    await expect(fetchFeed(`http://localhost:${port}/cal.ics`)).rejects.toThrow(/private network/);
  });

  it("reads a calendar, plain or compressed, through a redirect", async () => {
    expect(await fetchFeed(`${base}/cal.ics`, test)).toBe(ICS);
    expect(await fetchFeed(`${base}/gzip.ics`, test)).toBe(ICS);
    expect(await fetchFeed(`${base}/moved`, test)).toBe(ICS);
  });

  it("says why a link gives no calendar", async () => {
    await expect(fetchFeed(`${base}/loop`, test)).rejects.toThrow(/redirects too many/);
    await expect(fetchFeed(`${base}/html`, test)).rejects.toThrow(/does not give a calendar/);
    await expect(fetchFeed(`${base}/private`, test)).rejects.toThrow(/refused/);
    await expect(fetchFeed(`${base}/none`, test)).rejects.toThrow(/Nothing is at this link/);
    await expect(fetchFeed(`${base}/big`, { ...test, maxBytes: 1024 })).rejects.toThrow(
      /too large/,
    );
  });
});
