import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@questline/db";
import { FACEIT_ID, faceitHistory, faceitPlayer, faceitStats, fakeFetch, json } from "./fixtures";
import {
  checkAccount,
  ELO_SERIES,
  forgetSteamCodes,
  loadCs2,
  openCode,
  saveSteamCodes,
  sealCode,
} from "./ingest";
import { dueAccounts } from "./poller";
import { encodeShareCode } from "./sharecode";

process.env.SESSION_SECRET ??= "test-only-secret-test-only-secret-1234";

describe("the Steam code at rest", () => {
  it("is sealed and opened again, never stored in clear", () => {
    const s = sealCode("AAAA-BBBBB-CCCC");
    expect(s).not.toContain("AAAA");
    expect(openCode(s)).toBe("AAAA-BBBBB-CCCC");
    expect(openCode(s.slice(0, -2) + "xx")).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("CS2 ingest against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `cs${Date.now().toString(36)}`;
  const steam = { me: "76561197000000101", other: "76561197000000102" };
  const ids = { me: "", other: "" };
  const code = (n: number) =>
    encodeShareCode({
      matchId: String(3230642215713767580n + BigInt(n)),
      reservationId: "3230647599455273103",
      tvPort: 27015 + n,
    });

  // Elo points have no cascade: they go before their accounts.
  const clean = async () => {
    const where = { account: { steamId: { in: Object.values(steam) } } };
    await admin.metricSnapshot.deleteMany({ where });
    await admin.account.deleteMany({ where: { steamId: { in: Object.values(steam) } } });
  };

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    await clean();
    ids.me = (
      await admin.account.create({
        data: { steamId: steam.me, displayName: "Me", handle: `${tag}_me` },
      })
    ).id;
    ids.other = (
      await admin.account.create({
        data: { steamId: steam.other, displayName: "Other", handle: `${tag}_ot` },
      })
    ).id;
  });
  afterAll(async () => {
    await clean();
    await db.$disconnect();
    await admin.$disconnect();
  });

  const t1 = Math.floor(Date.now() / 1000) - 7200;
  const faceitRoutes = (matches: [string, number][]) =>
    fakeFetch([
      ["/players?game=cs2", () => json(faceitPlayer)],
      ["/history", () => json(faceitHistory(matches))],
      ["/stats", () => json(faceitStats(0))],
    ]);

  it("reads new FACEIT matches once, with the member's line and Elo", async () => {
    const f = faceitRoutes([
      ["m2", t1 + 3600],
      ["m1", t1],
    ]);
    const r = await checkAccount(db, ids.me, steam.me, { faceitKey: "k", fetch: f });
    expect(r).toEqual({ added: 2, errors: [] });
    const v = await loadCs2(db, ids.me, { faceitKey: "k" });
    expect(v.faceit).toEqual({ nickname: "evan_fc", elo: 1840, level: 8 });
    expect(v.matches.map((m) => m.map)).toEqual(["de_mirage", "de_mirage"]);
    expect(v.matches[0]).toMatchObject({
      result: "win",
      score: "13-9",
      stats: { kills: 21, adr: 92.4, eloAfter: 1840 },
    });
    expect(v.matches[1]!.stats).not.toHaveProperty("eloAfter");

    // Again: nothing new, no second Elo point.
    expect(
      (
        await checkAccount(db, ids.me, steam.me, {
          faceitKey: "k",
          fetch: faceitRoutes([["m2", t1 + 3600]]),
        })
      ).added,
    ).toBe(0);
    const elo = await admin.metricSnapshot.findMany({
      where: { accountId: ids.me, series: ELO_SERIES },
    });
    expect(elo.map((e) => e.value)).toEqual([1840]);
  });

  it("follows Steam's share codes from the one pasted", async () => {
    const steamKey = "s";
    // Saving asks Steam once: a wrong authentication code is refused.
    await expect(
      saveSteamCodes(
        db,
        ids.me,
        steam.me,
        { authCode: "AAAA-BBBBB-CCCC", shareCode: code(0) },
        { steamKey, fetch: fakeFetch([["GetNext", () => json({}, 403)]]) },
      ),
    ).rejects.toThrow("authentication code");
    await expect(
      saveSteamCodes(db, ids.me, steam.me, { authCode: "nope", shareCode: code(0) }, {}),
    ).rejects.toThrow("AAAA-AAAAA-AAAA");

    await saveSteamCodes(
      db,
      ids.me,
      steam.me,
      { authCode: "aaaa-bbbbb-cccc", shareCode: code(0) },
      { steamKey, fetch: fakeFetch([["GetNext", () => json({}, 202)]]) },
    );
    const stored = await admin.cs2Link.findUniqueOrThrow({ where: { accountId: ids.me } });
    expect(stored.steamAuthCode).not.toContain("AAAA");
    expect(openCode(stored.steamAuthCode!)).toBe("AAAA-BBBBB-CCCC");

    const chain = [code(1), code(2)];
    const f = fakeFetch([
      [
        "GetNext",
        () => {
          const known = decodeURIComponent(f.calls.at(-1)!.split("knowncode=")[1]!);
          const i = [code(0), ...chain].indexOf(known);
          return i < chain.length
            ? json({ result: { nextcode: chain[i] } })
            : json({ result: { nextcode: "n/a" } }, 202);
        },
      ],
    ]);
    expect((await checkAccount(db, ids.me, steam.me, { steamKey, fetch: f })).added).toBe(2);
    const v = await loadCs2(db, ids.me, { steamKey });
    expect(v.steam).toEqual({ linked: true, shareCode: code(2) });
    const valve = v.matches.filter((m) => m.source === "valve");
    expect(valve).toHaveLength(2);
    expect(valve[0]).toMatchObject({ timeExact: false, stats: null });

    await forgetSteamCodes(db, ids.me);
    expect((await loadCs2(db, ids.me)).steam).toEqual({ linked: false, shareCode: null });
  });

  it("keeps each member's matches to themselves", async () => {
    expect((await loadCs2(db, ids.other)).matches).toEqual([]);
  });

  it("names whose turn it is: never checked first, then by the interval", async () => {
    const due = (await dueAccounts(db, 10, 500)).map((a) => a.id);
    expect(due).toContain(ids.other);
    expect(due).not.toContain(ids.me); // just checked
    const later = (await dueAccounts(db, 0, 500)).map((a) => a.id);
    expect(later).toContain(ids.me);
  });

  it("records a source's failure on the link and goes on", async () => {
    const f = fakeFetch([["/players", () => json({}, 503)]]);
    const r = await checkAccount(db, ids.other, steam.other, { faceitKey: "k", fetch: f });
    expect(r.errors[0]).toContain("FACEIT");
    expect((await loadCs2(db, ids.other)).error).toContain("FACEIT answered 503");
    expect(FACEIT_ID).toBeTruthy();
  });
});
