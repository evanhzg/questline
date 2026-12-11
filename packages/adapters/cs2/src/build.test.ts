import { describe, expect, it } from "vitest";
import { buildDemo, positionTicks, roundWindows, type RawEvent, type RawTick } from "./build";
import { demoFile } from "./files";
import { demoDocSchema, LIMITS } from "./format";
import { demoLine, demoResult, findPlayer } from "./rules";

// Four players, two a side: A1 and A2 start CT, B1 and B2 start T; sides swap after round 2.
const P = {
  A1: "76561197000000001",
  A2: "76561197000000002",
  B1: "76561197000000003",
  B2: "76561197000000004",
};
const name = (id: string) => Object.entries(P).find(([, v]) => v === id)![0];
const sideNum = (id: string, round: number) => {
  const a = id === P.A1 || id === P.A2;
  const ct = round <= 2 ? a : !a;
  return ct ? 3 : 2;
};
const at = (prefix: string, id: string, round: number, place = "Mid") => ({
  [`${prefix}steamid`]: id,
  [`${prefix}name`]: name(id),
  [`${prefix}team_num`]: sideNum(id, round),
  [`${prefix}X`]: 10.4,
  [`${prefix}Y`]: -20.6,
  [`${prefix}Z`]: 1,
  [`${prefix}last_place_name`]: place,
});
const ev = (event_name: string, tick: number, extra: Record<string, unknown> = {}): RawEvent => ({
  event_name,
  tick,
  ...extra,
});
const kill = (tick: number, round: number, killer: string, victim: string, extra = {}) =>
  ev("player_death", tick, {
    ...at("attacker_", killer, round),
    ...at("user_", victim, round, "BombsiteB"),
    weapon: "ak47",
    headshot: true,
    penetrated: 0,
    ...extra,
  });
const hurt = (
  tick: number,
  round: number,
  attacker: string,
  victim: string,
  dmg: number,
  left: number,
  weapon = "ak47",
) =>
  ev("player_hurt", tick, {
    ...at("attacker_", attacker, round),
    ...at("user_", victim, round),
    dmg_health: dmg,
    dmg_armor: 5,
    health: left,
    weapon,
  });

// Round starts (freeze end) at 1000, 2000, 3000; each ends 640 ticks (10 s) later.
const events: RawEvent[] = [
  // Warmup, a knife round and a restart: all before the last begin_new_match.
  ev("round_freeze_end", 100, { is_warmup_period: true }),
  ev("round_end", 300, { winner: "T", reason: "ct_killed", total_rounds_played: 1 }),
  kill(250, 1, P.B1, P.A1),
  ev("begin_new_match", 500),
  // Round 1: B1 opens on A1, A2 trades B1 within 5 s, then B2 kills A2. T wins.
  ev("round_freeze_end", 1000, { total_rounds_played: 0 }),
  hurt(1100, 1, P.B1, P.A1, 80, 20),
  hurt(1110, 1, P.B1, P.A1, 55, 0), // only 20 left: counts 20
  kill(1110, 1, P.B1, P.A1),
  hurt(1200, 1, P.A2, P.B1, 100, 0),
  kill(1200, 1, P.A2, P.B1, { headshot: false }),
  ev("bomb_planted", 1300, { ...at("user_", P.B2, 1, "BombsiteB") }),
  kill(1600, 1, P.B2, P.A2),
  ev("round_end", 1640, { winner: "T", reason: "ct_killed", total_rounds_played: 1 }),
  ev("bomb_exploded", 1700, {}),
  ev("round_officially_ended", 1900, { total_rounds_played: 1 }),
  // Round 2, played, then restored from a backup: replaced by the next round 2.
  ev("round_freeze_end", 2000, { total_rounds_played: 1 }),
  kill(2100, 2, P.A1, P.B2),
  ev("round_end", 2640, { winner: "CT", reason: "t_killed", total_rounds_played: 2 }),
  ev("round_officially_ended", 2700, { total_rounds_played: 2 }),
  ev("round_freeze_end", 3000, { total_rounds_played: 1 }),
  ev("flashbang_detonate", 3050, { ...at("user_", P.A2, 2), x: 5, y: 6, z: 7 }),
  ev("player_blind", 3060, {
    ...at("attacker_", P.A2, 2),
    ...at("user_", P.B1, 2),
    blind_duration: 2.34,
  }),
  kill(3100, 2, P.A1, P.B1, { assister_steamid: P.A2, assister_name: "A2", assistedflash: true }),
  kill(3200, 2, P.A1, P.B2),
  ev("round_end", 3640, { winner: "CT", reason: "t_killed", total_rounds_played: 2 }),
  ev("round_officially_ended", 3700, { total_rounds_played: 2 }),
  // Round 3, sides swapped: A is T now. A1 is left alone against B1 and wins.
  ev("round_freeze_end", 4000, { total_rounds_played: 2 }),
  hurt(4050, 3, P.B1, P.A2, 30, 70, "hegrenade"),
  kill(4100, 3, P.B1, P.A2),
  kill(4200, 3, P.A1, P.B2),
  kill(4300, 3, P.A1, P.B1),
  ev("round_end", 4640, { winner: "T", reason: "ct_killed", total_rounds_played: 3 }),
];

const ticks: RawTick[] = [1000, 3000, 4000].flatMap((tick, i) =>
  Object.values(P).map((id) => ({
    tick,
    steamid: id,
    name: name(id),
    team_num: sideNum(id, i === 2 ? 3 : i + 1),
    is_alive: true,
    X: 1.4,
    Y: 2.6,
    last_place_name: "Spawn",
  })),
);

const doc = buildDemo({
  header: { map_name: "de_test", server_name: "FACEIT.com", patch_version: "14021" },
  events,
  ticks,
});

describe("rounds", () => {
  it("leaves out warmup and restarts, and keeps a restored round's replay", () => {
    const w = roundWindows(events);
    expect(w.map((x) => [x.n, x.start])).toEqual([
      [1, 1000],
      [2, 3000],
      [3, 4000],
    ]);
  });

  it("follows the halftime swap and keeps the score per team", () => {
    expect(doc.rounds.map((r) => [r.n, r.ctTeam, r.winner, r.score])).toEqual([
      [1, 0, "T", [0, 1]],
      [2, 0, "CT", [1, 1]],
      [3, 1, "T", [2, 1]],
    ]);
    expect(doc.players.map((p) => [p.name, p.team])).toEqual([
      ["A1", 0],
      ["A2", 0],
      ["B1", 1],
      ["B2", 1],
    ]);
  });

  it("reads the bomb: site from the planter's place", () => {
    expect(doc.rounds[0]!.bomb).toMatchObject({ site: "B", planter: 3, exploded: true });
    expect(doc.rounds[0]!.bomb!.plantedAt).toBe(4.7);
  });

  it("names the position ticks: every 5 seconds of each round", () => {
    expect(positionTicks(events)).toEqual([1000, 1320, 1640, 3000, 3320, 3640, 4000, 4320, 4640]);
  });
});

describe("events", () => {
  it("caps damage at the health left and adds up hits", () => {
    const d = doc.damage.find((x) => x.r === 1 && x.victim === 0)!;
    expect(d).toMatchObject({ attacker: 2, hp: 100, hits: 2, armor: 10 });
  });

  it("marks a trade on both kills", () => {
    const [open, revenge] = doc.kills.filter((k) => k.r === 1);
    expect(open).toMatchObject({ killer: 2, victim: 0, traded: true, trade: false, t: 1.7 });
    expect(revenge).toMatchObject({ killer: 1, victim: 2, trade: true });
  });

  it("keeps utility and blinds", () => {
    expect(doc.utility).toEqual([
      { r: 2, t: 0.8, by: 1, kind: "flash", at: [5, 6, 7], byPlace: "Mid" },
    ]);
    expect(doc.blinds).toEqual([{ r: 2, t: 0.9, by: 1, victim: 2, seconds: 2.3 }]);
  });

  it("passes the server's check", () => {
    expect(demoDocSchema.safeParse(doc).success).toBe(true);
  });
});

describe("a player's line", () => {
  const a1 = findPlayer(doc, P.A1);

  it("counts kills, deaths, KAST, openings and the clutch", () => {
    const l = demoLine(doc, a1);
    expect(l).toMatchObject({
      rounds: 3,
      kills: 4,
      deaths: 1,
      openingKills: 1,
      openingDeaths: 1,
      tradedDeaths: 1,
      clutches: 1,
      clutchesWon: 1,
      kast: 100,
    });
    expect(demoLine(doc, 2).flashAssists).toBe(0);
    expect(demoLine(doc, 1).flashAssists).toBe(1);
    expect(demoLine(doc, 2).utilityDamage).toBe(30);
  });

  it("splits by side", () => {
    expect(demoLine(doc, a1, (_, side) => side === "T").kills).toBe(2);
  });

  it("gives the result from the player's side", () => {
    expect(demoResult(doc, a1)).toEqual({
      map: "de_test",
      result: "win",
      score: "2-1",
      startSide: "CT",
    });
    expect(demoResult(doc, 2).result).toBe("loss");
  });
});

describe("the server's check", () => {
  it("refuses a player number that points nowhere", () => {
    const bad = { ...doc, kills: [{ ...doc.kills[0]!, killer: 9 }] };
    expect(demoDocSchema.safeParse(bad).success).toBe(false);
  });

  it("refuses too many kills", () => {
    const many = { ...doc, kills: Array(LIMITS.kills + 1).fill(doc.kills[0]) };
    expect(demoDocSchema.safeParse(many).success).toBe(false);
  });
});

describe("demo files", () => {
  it("knows FACEIT's names and CS2's replays", () => {
    expect(demoFile("1-26c12c64-7170-4602-b5c3-0604b923990a-1-1.dem.gz")).toEqual({
      source: "faceit",
      sourceId: "1-26c12c64-7170-4602-b5c3-0604b923990a",
      packing: "gzip",
    });
    expect(demoFile("1-26C12C64-7170-4602-B5C3-0604B923990A.dem.zst")?.packing).toBe("zstd");
    expect(demoFile("match730_003712345678901234567_1234567890_181.dem")).toEqual({
      source: "valve",
      sourceId: "match730_003712345678901234567_1234567890_181",
      packing: "none",
    });
  });

  it("leaves other files alone", () => {
    for (const n of [
      "1-26c12c64-7170-4602-b5c3-0604b923990a-1-1.dem.gz.crdownload",
      "1-26c12c64-7170-4602-b5c3-0604b923990a-1-2.dem.gz",
      "pov.dem",
      "vitality-vs-mouz-m1-mirage.dem",
    ])
      expect(demoFile(n)).toBeNull();
  });
});
