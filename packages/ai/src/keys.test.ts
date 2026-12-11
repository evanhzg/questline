import { describe, expect, it } from "vitest";
import { ANTHROPIC_KEY, generateKeyPair, keyHint, KeyError, openKey, sealKey } from "./keys";
import { capOf, isCap, isKeyJob, monthStart, runBudget } from "./own";

const key = "sk-ant-api03-" + "a".repeat(40) + "WXYZ";

describe("sealed API keys", () => {
  it("seals with the public key and opens only with its private key", () => {
    const pair = generateKeyPair();
    const sealed = sealKey(key, pair.publicKey);
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain(key.slice(10));
    expect(sealKey(key, pair.publicKey)).not.toBe(sealed);
    expect(openKey(sealed, pair.privateKey)).toBe(key);
    // PEM written on one line in an environment file.
    expect(openKey(sealed, pair.privateKey.replace(/\n/g, "\\n"))).toBe(key);
    expect(() => openKey(sealed, generateKeyPair().privateKey)).toThrow(KeyError);
    // One line of base64 DER, as deploy/key-runner.sh writes them with openssl.
    const b64 = (p: string) => p.replace(/-----[A-Z ]+-----|\s/g, "");
    expect(openKey(sealKey(key, b64(pair.publicKey)), b64(pair.privateKey))).toBe(key);
  });

  it("refuses a changed seal and a public key of the wrong kind", () => {
    const pair = generateKeyPair();
    const parts = sealKey(key, pair.publicKey).split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => openKey(parts.join("."), pair.privateKey)).toThrow(KeyError);
    expect(() => openKey("v2.a.b.c.d", pair.privateKey)).toThrow(KeyError);
    expect(() => sealKey(key, "not a key")).toThrow(KeyError);
  });

  it("knows an Anthropic key and shows only its end", () => {
    expect(ANTHROPIC_KEY.test(key)).toBe(true);
    expect(ANTHROPIC_KEY.test("sk-proj-abc")).toBe(false);
    expect(ANTHROPIC_KEY.test(`${key} `)).toBe(false);
    expect(keyHint(key)).toBe("…WXYZ");
  });
});

describe("the monthly cap", () => {
  it("defaults to $5, and takes whole dollars from 1 to 100", () => {
    expect(capOf(null)).toBe(5);
    expect(capOf(12)).toBe(12);
    expect([1, 100].every(isCap)).toBe(true);
    expect([0, 101, 2.5, "5"].some(isCap)).toBe(false);
  });
  it("gives a run what is left, and nothing once the cap is reached", () => {
    expect(runBudget(1, 5, 0)).toBe(1);
    expect(runBudget(1, 5, 4.6)).toBe(0.4);
    expect(runBudget(1, 5, 4.999)).toBeNull();
    expect(runBudget(1, 5, 7)).toBeNull();
  });
  it("runs only a friend's own jobs", () => {
    expect(isKeyJob("ask")).toBe(true);
    expect(isKeyJob("translate")).toBe(false);
    expect(monthStart(new Date("2026-12-31T23:59:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});
