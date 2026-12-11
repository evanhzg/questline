// What the desktop agent sends for one CS2 demo (6.2): the round events, never the demo itself.
// Players are numbered by their place in `players`; times are seconds from the round's freeze end;
// positions are game units, rounded. The server checks every body against `demoDocSchema`.
import { z } from "zod";

/** Bumped when the shape changes, so the server can tell old readings from new ones. */
export const DEMO_FORMAT = 1;

export type Side = "T" | "CT";
/** x, y, z in game units. */
export type Vec = [number, number, number];
/** 0: the team that started on CT; 1: the team that started on T. */
export type Team = 0 | 1;

export interface DemoPlayer {
  /** SteamID64; null for a bot. */
  steamId: string | null;
  name: string;
  team: Team;
}

export interface DemoRound {
  /** 1 for the match's first round (warmup and restarts left out). */
  n: number;
  winner: Side | null;
  /** The game's reason, such as "bomb_exploded", "ct_killed", "t_killed", "bomb_defused", "time_ran_out". */
  reason: string;
  /** Which team played CT this round. */
  ctTeam: Team;
  /** Rounds won by team 0 and team 1 after this round. */
  score: [number, number];
  /** Seconds from the freeze end to the round's end. */
  length: number;
  bomb: {
    plantedAt: number | null;
    site: "A" | "B" | null;
    planter: number | null;
    defusedAt: number | null;
    defuser: number | null;
    exploded: boolean;
  } | null;
}

export interface DemoKill {
  r: number;
  t: number;
  /** Null for a death with no player behind it (fall, the bomb, the world). */
  killer: number | null;
  victim: number;
  assister: number | null;
  flashAssist: boolean;
  weapon: string;
  headshot: boolean;
  wallbang: boolean;
  throughSmoke: boolean;
  /** The killer was flashed. */
  blind: boolean;
  noScope: boolean;
  inAir: boolean;
  killerAt: Vec | null;
  victimAt: Vec;
  killerPlace: string | null;
  victimPlace: string | null;
  /** After the round was won (an exit kill). */
  afterEnd: boolean;
  /** This kill avenged a teammate killed within the trade window. */
  trade: boolean;
  /** This death was avenged by a teammate within the trade window. */
  traded: boolean;
}

/** Damage from one player to another with one weapon in a round, capped at the health the victim had. */
export interface DemoDamage {
  r: number;
  /** Null for damage with no player behind it (fall, the bomb). */
  attacker: number | null;
  victim: number;
  weapon: string;
  hp: number;
  armor: number;
  hits: number;
}

export type UtilityKind = "smoke" | "flash" | "he" | "molotov";

/** A grenade where it went off. */
export interface DemoUtility {
  r: number;
  t: number;
  by: number;
  kind: UtilityKind;
  at: Vec;
  /** Where the thrower stood when it went off. */
  byPlace: string | null;
}

/** A player blinded by a flash. */
export interface DemoBlind {
  r: number;
  t: number;
  by: number;
  victim: number;
  seconds: number;
}

/** Every player's place at one moment of a round: x, y and the map's place name; null when dead. */
export interface DemoPositions {
  r: number;
  t: number;
  at: ([number, number, string] | null)[];
}

export interface DemoDoc {
  format: typeof DEMO_FORMAT;
  map: string;
  server: string;
  /** The game build the demo was recorded on. */
  patch: number | null;
  tickrate: number;
  players: DemoPlayer[];
  rounds: DemoRound[];
  kills: DemoKill[];
  damage: DemoDamage[];
  utility: DemoUtility[];
  blinds: DemoBlind[];
  positions: DemoPositions[];
}

/** Seconds a teammate has to avenge a death for it to count as traded. */
export const TRADE_SECONDS = 5;
/** Positions are taken this often in a round. */
export const POSITION_EVERY_SECONDS = 5;

// ---------- The server's check ----------

/** Generous limits: a long overtime match fits, a body made up to fill the database does not. */
export const LIMITS = {
  players: 24,
  rounds: 80,
  kills: 2000,
  damage: 8000,
  utility: 4000,
  blinds: 4000,
  positions: 80 * 40,
} as const;

const coord = z.number().finite().min(-20_000).max(20_000);
const vec = z.tuple([coord, coord, coord]);
const seconds = z.number().finite().min(-30).max(1_000);
const text = (max: number) => z.string().max(max);
const place = text(48).nullable();
const idx = z
  .number()
  .int()
  .min(0)
  .max(LIMITS.players - 1);
const round = z.number().int().min(1).max(LIMITS.rounds);
const side = z.enum(["T", "CT"]);
const team = z.union([z.literal(0), z.literal(1)]);

export const demoDocSchema = z
  .object({
    format: z.literal(DEMO_FORMAT),
    map: text(64),
    server: text(128),
    patch: z.number().int().nonnegative().nullable(),
    tickrate: z.number().int().min(1).max(256),
    players: z
      .array(
        z.object({
          steamId: z
            .string()
            .regex(/^\d{17}$/)
            .nullable(),
          name: text(64),
          team,
        }),
      )
      .min(1)
      .max(LIMITS.players),
    rounds: z
      .array(
        z.object({
          n: round,
          winner: side.nullable(),
          reason: text(32),
          ctTeam: team,
          score: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
          length: seconds,
          bomb: z
            .object({
              plantedAt: seconds.nullable(),
              site: z.enum(["A", "B"]).nullable(),
              planter: idx.nullable(),
              defusedAt: seconds.nullable(),
              defuser: idx.nullable(),
              exploded: z.boolean(),
            })
            .nullable(),
        }),
      )
      .max(LIMITS.rounds),
    kills: z
      .array(
        z.object({
          r: round,
          t: seconds,
          killer: idx.nullable(),
          victim: idx,
          assister: idx.nullable(),
          flashAssist: z.boolean(),
          weapon: text(32),
          headshot: z.boolean(),
          wallbang: z.boolean(),
          throughSmoke: z.boolean(),
          blind: z.boolean(),
          noScope: z.boolean(),
          inAir: z.boolean(),
          killerAt: vec.nullable(),
          victimAt: vec,
          killerPlace: place,
          victimPlace: place,
          afterEnd: z.boolean(),
          trade: z.boolean(),
          traded: z.boolean(),
        }),
      )
      .max(LIMITS.kills),
    damage: z
      .array(
        z.object({
          r: round,
          attacker: idx.nullable(),
          victim: idx,
          weapon: text(32),
          hp: z.number().int().min(0).max(100_000),
          armor: z.number().int().min(0).max(100_000),
          hits: z.number().int().min(1).max(10_000),
        }),
      )
      .max(LIMITS.damage),
    utility: z
      .array(
        z.object({
          r: round,
          t: seconds,
          by: idx,
          kind: z.enum(["smoke", "flash", "he", "molotov"]),
          at: vec,
          byPlace: place,
        }),
      )
      .max(LIMITS.utility),
    blinds: z
      .array(
        z.object({
          r: round,
          t: seconds,
          by: idx,
          victim: idx,
          seconds: z.number().finite().min(0).max(30),
        }),
      )
      .max(LIMITS.blinds),
    positions: z
      .array(
        z.object({
          r: round,
          t: seconds,
          at: z.array(z.tuple([coord, coord, text(48)]).nullable()).max(LIMITS.players),
        }),
      )
      .max(LIMITS.positions),
  })
  .superRefine((d, ctx) => {
    // Every player number points at a player.
    const n = d.players.length;
    const bad = (i: number | null) => i !== null && i >= n;
    const flag = (path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message: "no such player", path });
    d.kills.forEach((k, i) => {
      if (bad(k.killer) || bad(k.victim) || bad(k.assister)) flag(["kills", i]);
    });
    d.damage.forEach((x, i) => {
      if (bad(x.attacker) || bad(x.victim)) flag(["damage", i]);
    });
    d.utility.forEach((x, i) => bad(x.by) && flag(["utility", i]));
    d.blinds.forEach((x, i) => (bad(x.by) || bad(x.victim)) && flag(["blinds", i]));
    d.rounds.forEach(
      (x, i) =>
        (bad(x.bomb?.planter ?? null) || bad(x.bomb?.defuser ?? null)) && flag(["rounds", i]),
    );
    d.positions.forEach((x, i) => x.at.length > n && flag(["positions", i]));
  });
