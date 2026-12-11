import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLeetifyCache,
  faceit,
  faceitLine,
  leetifyProfile,
  LEETIFY_CACHE_MS,
  nextShareCode,
  SourceError,
} from "./clients";
import {
  FACEIT_ID,
  STEAM_ID,
  faceitHistory,
  faceitPlayer,
  faceitStats,
  fakeFetch,
  json,
  leetifyProfileBody,
} from "./fixtures";

describe("FACEIT", () => {
  it("finds the player from the Steam ID and reads Elo and level", async () => {
    const f = fakeFetch([["/players?game=cs2", () => json(faceitPlayer)]]);
    expect(await faceit("k", f).player(STEAM_ID)).toEqual({
      id: FACEIT_ID,
      nickname: "evan_fc",
      elo: 1840,
      level: 8,
    });
    expect(f.calls[0]).toContain(`game_player_id=${STEAM_ID}`);
    expect(await faceit("k", fakeFetch([])).player(STEAM_ID)).toBeNull();
  });

  it("reads history and the member's own line, own side first", async () => {
    const f = fakeFetch([["/history", () => json(faceitHistory([["m1", 1_765_000_000]]))]]);
    const h = await faceit("k", f).history(FACEIT_ID, new Date(0));
    expect(h).toEqual([
      {
        matchId: "m1",
        finishedAt: new Date(1_765_000_000_000),
        url: "https://www.faceit.com/en/cs2/room/m1",
      },
    ]);
    expect(faceitLine(faceitStats(0).rounds[0]!, FACEIT_ID)).toMatchObject({
      map: "de_mirage",
      result: "win",
      score: "13-9",
      stats: {
        kills: 21,
        deaths: 14,
        assists: 5,
        kd: 1.5,
        hsPct: 48,
        adr: 92.4,
        mvps: 4,
        rounds: 22,
      },
    });
    expect(faceitLine(faceitStats(1).rounds[0]!, FACEIT_ID)).toMatchObject({
      result: "loss",
      score: "9-13",
    });
    expect(faceitLine(faceitStats(0).rounds[0]!, "nobody")).toBeNull();
  });

  it("says a refused key is not worth retrying", async () => {
    const f = fakeFetch([["/players", () => json({}, 401)]]);
    await expect(faceit("bad", f).player(STEAM_ID)).rejects.toMatchObject({ transient: false });
  });
});

describe("Steam share codes", () => {
  const next = "CSGO-GADqf-jjyJ8-cSP2r-smZRo-TO2xK";
  it("gives the next code, or none", async () => {
    expect(
      await nextShareCode(
        "k",
        STEAM_ID,
        "A",
        "B",
        fakeFetch([["GetNext", () => json({ result: { nextcode: next } })]]),
      ),
    ).toBe(next);
    expect(
      await nextShareCode(
        "k",
        STEAM_ID,
        "A",
        "B",
        fakeFetch([["GetNext", () => json({ result: { nextcode: "n/a" } }, 202)]]),
      ),
    ).toBeNull();
    expect(
      await nextShareCode(
        "k",
        STEAM_ID,
        "A",
        "B",
        fakeFetch([["GetNext", () => json({ result: { nextcode: "n/a" } })]]),
      ),
    ).toBeNull();
  });
  it("names a wrong code", async () => {
    const e403 = await nextShareCode(
      "k",
      STEAM_ID,
      "A",
      "B",
      fakeFetch([["GetNext", () => json({}, 403)]]),
    ).catch((e) => e);
    expect(e403).toBeInstanceOf(SourceError);
    expect(e403.message).toContain("authentication code");
    const e412 = await nextShareCode(
      "k",
      STEAM_ID,
      "A",
      "B",
      fakeFetch([["GetNext", () => json({}, 412)]]),
    ).catch((e) => e);
    expect(e412.message).toContain("share code");
    expect(
      (
        await nextShareCode(
          "k",
          STEAM_ID,
          "A",
          "B",
          fakeFetch([["GetNext", () => json({}, 500)]]),
        ).catch((e) => e)
      ).transient,
    ).toBe(true);
  });
});

describe("Leetify", () => {
  beforeEach(clearLeetifyCache);
  it("shows the ratings as Leetify gives them, cached under 8 hours", async () => {
    const f = fakeFetch([["/v3/profile", () => json(leetifyProfileBody)]]);
    const v = await leetifyProfile("k", STEAM_ID, f, 0);
    expect(v?.rating).toEqual({
      aim: 71.2,
      positioning: 55.4,
      utility: 48.9,
      clutch: 0.12,
      opening: 0.03,
    });
    expect(v?.ranks).toEqual({ premier: 18250, leetify: 2.1, faceitElo: 1840 });
    await leetifyProfile("k", STEAM_ID, f, LEETIFY_CACHE_MS - 1);
    expect(f.calls).toHaveLength(1);
    await leetifyProfile("k", STEAM_ID, f, LEETIFY_CACHE_MS + 1);
    expect(f.calls).toHaveLength(2);
    expect(LEETIFY_CACHE_MS).toBeLessThanOrEqual(8 * 3600_000);
  });
  it("gives null for a player Leetify does not know", async () => {
    expect(await leetifyProfile("k", STEAM_ID, fakeFetch([]))).toBeNull();
  });
});
