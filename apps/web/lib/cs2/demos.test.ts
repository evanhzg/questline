import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asAccount, createDb, type Db } from "@questline/db";
import { DEMO_FORMAT, type DemoDoc } from "@questline/cs2";
import { demoInput, recordDemo, wantedDemos, type DemoInput } from "./demos";
import { fakeFetch, json } from "./fixtures";

process.env.SESSION_SECRET ??= "test-only-secret-test-only-secret-1234";

const steam = {
  me: "76561197000000201",
  other: "76561197000000202",
  stranger: "76561197000000203",
};

/** One round: the member (CT) kills the stranger and wins. */
const doc = (me: string): DemoDoc => ({
  format: DEMO_FORMAT,
  map: "de_mirage",
  server: "Valve Counter-Strike 2 eu_west Server",
  patch: 14021,
  tickrate: 64,
  players: [
    { steamId: me, name: "Me", team: 0 },
    { steamId: steam.stranger, name: "Them", team: 1 },
  ],
  rounds: [
    { n: 1, winner: "CT", reason: "t_killed", ctTeam: 0, score: [1, 0], length: 40, bomb: null },
  ],
  kills: [
    {
      r: 1,
      t: 12.5,
      killer: 0,
      victim: 1,
      assister: null,
      flashAssist: false,
      weapon: "ak47",
      headshot: true,
      wallbang: false,
      throughSmoke: false,
      blind: false,
      noScope: false,
      inAir: false,
      killerAt: [1, 2, 3],
      victimAt: [4, 5, 6],
      killerPlace: "Connector",
      victimPlace: "Jungle",
      afterEnd: false,
      trade: false,
      traded: false,
    },
  ],
  damage: [{ r: 1, attacker: 0, victim: 1, weapon: "ak47", hp: 100, armor: 10, hits: 2 }],
  utility: [],
  blinds: [],
  positions: [
    {
      r: 1,
      t: 0,
      at: [
        [1, 2, "CTSpawn"],
        [3, 4, "TSpawn"],
      ],
    },
  ],
});

const VALVE_ID = "match730_003712345678901234567_1234567890_181";
const FACEIT_ID = "1-26c12c64-7170-4602-b5c3-0604b923990a";
const input = (over: Partial<DemoInput> = {}, me = steam.me): DemoInput =>
  demoInput.parse({
    source: "valve",
    sourceId: VALVE_ID,
    fileName: `${VALVE_ID}.dem`,
    fileTime: "2026-12-11T19:00:00.000Z",
    doc: doc(me),
    ...over,
  });

describe("the demo body check", () => {
  it("takes a FACEIT match id or a replay name, nothing else", () => {
    expect(() => input({ source: "faceit", sourceId: FACEIT_ID })).not.toThrow();
    expect(() => input({ sourceId: "../../etc/passwd" })).toThrow();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("CS2 demos against Postgres", () => {
  let db: Db;
  let admin: Db;
  const tag = `cd${Date.now().toString(36)}`;
  const ids = { me: "", other: "" };
  const clean = () =>
    admin.account.deleteMany({ where: { steamId: { in: [steam.me, steam.other] } } });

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

  it("makes a Valve match from its demo, with the member's line, once", async () => {
    const first = await recordDemo(
      db,
      ids.me,
      null,
      input(),
      undefined,
      new Date("2026-12-11T20:00:00Z"),
    );
    expect(first.status).toBe(201);
    if (first.status !== 201) return;
    expect(first.body).toMatchObject({ created: true, map: "de_mirage", result: "win 1-0" });
    expect(first.body.line).toMatchObject({
      kills: 1,
      deaths: 0,
      adr: 100,
      hsPct: 100,
      kast: 100,
      openingKills: 1,
    });
    const match = await admin.cs2Match.findUniqueOrThrow({
      where: { id: first.body.matchId },
      include: { demo: true },
    });
    expect(match).toMatchObject({
      source: "valve",
      map: "de_mirage",
      result: "win",
      score: "1-0",
      mode: null,
    });
    expect(match.playedAt.toISOString()).toBe("2026-12-11T19:00:00.000Z");
    expect(match.demo).toMatchObject({
      player: 0,
      rounds: 1,
      format: DEMO_FORMAT,
      accountId: ids.me,
    });

    const again = await recordDemo(db, ids.me, null, input());
    expect(again.status).toBe(200);
    expect(await admin.cs2Demo.count({ where: { accountId: ids.me } })).toBe(1);
  });

  it("keeps a file time in the future at now", async () => {
    const now = new Date("2026-12-11T20:00:00Z");
    const id = "match730_003712345678901234999_1234567890_181";
    const r = await recordDemo(
      db,
      ids.me,
      null,
      input({ sourceId: id, fileTime: "2027-01-01T00:00:00.000Z" }),
      undefined,
      now,
    );
    expect(r.status).toBe(201);
    const m = await admin.cs2Match.findFirstOrThrow({ where: { accountId: ids.me, sourceId: id } });
    expect(m.playedAt.toISOString()).toBe(now.toISOString());
  });

  it("refuses a demo the member did not play in", async () => {
    const r = await recordDemo(db, ids.other, null, input());
    expect(r).toEqual({ status: 422, body: { skipped: "you did not play in this match" } });
  });

  it("adds a FACEIT demo to the match FACEIT gave, leaving FACEIT's line", async () => {
    const id = "1-00000000-0000-4000-8000-000000000001";
    const m = await admin.cs2Match.create({
      data: {
        accountId: ids.me,
        source: "faceit",
        sourceId: id,
        playedAt: new Date(),
        mode: "faceit",
        stats: { kills: 30 },
      },
    });
    const r = await recordDemo(
      db,
      ids.me,
      null,
      input({ source: "faceit", sourceId: id }),
      async () => {
        throw new Error("not called: the match is known");
      },
    );
    expect(r.status).toBe(201);
    const after = await admin.cs2Match.findUniqueOrThrow({
      where: { id: m.id },
      include: { demo: true },
    });
    expect(after.stats).toEqual({ kills: 30 });
    expect(after.demo?.matchId).toBe(m.id);
  });

  it("checks FACEIT for a match it does not know yet, else answers later", async () => {
    const id = "1-00000000-0000-4000-8000-000000000002";
    const later = await recordDemo(
      db,
      ids.me,
      null,
      input({ source: "faceit", sourceId: id }),
      async () => {},
    );
    expect(later).toEqual({
      status: 202,
      body: { later: "FACEIT has not listed this match for you yet" },
    });

    const found = await recordDemo(
      db,
      ids.me,
      null,
      input({ source: "faceit", sourceId: id }),
      async () => {
        await admin.cs2Match.create({
          data: {
            accountId: ids.me,
            source: "faceit",
            sourceId: id,
            playedAt: new Date(),
            mode: "faceit",
          },
        });
      },
    );
    expect(found.status).toBe(201);
  });

  it("makes the FACEIT match from the demo on a server without FACEIT's key", async () => {
    const id = "1-00000000-0000-4000-8000-000000000003";
    const r = await recordDemo(db, ids.me, null, input({ source: "faceit", sourceId: id }));
    expect(r.status).toBe(201);
    const m = await admin.cs2Match.findFirstOrThrow({ where: { accountId: ids.me, sourceId: id } });
    expect(m).toMatchObject({ mode: "faceit", result: "win" });
  });

  it("hands out FACEIT links only for recent matches with no demo, and only with the downloads token", async () => {
    const now = new Date();
    const fresh = "1-00000000-0000-4000-8000-000000000010";
    const old = "1-00000000-0000-4000-8000-000000000011";
    await admin.cs2Match.createMany({
      data: [
        {
          accountId: ids.other,
          source: "faceit",
          sourceId: fresh,
          playedAt: new Date(now.getTime() - 86_400_000),
        },
        {
          accountId: ids.other,
          source: "faceit",
          sourceId: old,
          playedAt: new Date(now.getTime() - 30 * 86_400_000),
        },
      ],
    });
    const f = fakeFetch([
      [
        `/matches/${fresh}`,
        () => json({ demo_url: [`https://demos.faceit.com/cs2/${fresh}-1-1.dem.zst`] }),
      ],
      [
        "/download/v2/demos/download",
        () => json({ payload: { download_url: "https://signed.example/d.dem.zst?sig=x" } }),
      ],
    ]);
    expect(await wantedDemos(db, ids.other, { faceitKey: "k", fetch: f })).toEqual([]);
    expect(
      await wantedDemos(db, ids.other, { faceitKey: "k", downloadsToken: "t", fetch: f }, now),
    ).toEqual([
      { source: "faceit", sourceId: fresh, url: "https://signed.example/d.dem.zst?sig=x" },
    ]);
    // The member's own FACEIT matches that already have a demo are not asked for.
    expect(
      await wantedDemos(db, ids.me, { faceitKey: "k", downloadsToken: "t", fetch: f }, now),
    ).toEqual([]);
    expect(f.calls.filter((u) => u.includes("/matches/"))).toHaveLength(1);
  });

  it("keeps each member's demos to them", async () => {
    const seen = await asAccount(db, ids.other, (tx) => tx.cs2Demo.findMany({}));
    expect(seen).toEqual([]);
    const own = await asAccount(db, ids.me, (tx) => tx.cs2Demo.count({}));
    expect(own).toBeGreaterThan(0);
  });
});
