// Turns demoparser2's output into a DemoDoc (6.2). Pure, so it is tested without a demo: the desktop
// agent reads the demo (events in one pass, then positions at the ticks `positionTicks` names) and
// hands the rows here.
//
// What a real FACEIT demo showed (de_anubis, 2026-12-11): warmup, a played round and a restart come
// before the match's last `begin_new_match`; `round_end.total_rounds_played` already counts the round
// it ends; `player_hurt.dmg_health` is not capped at the health left; bomb sites come as entity
// numbers, so the planter's place name tells A from B.
import {
  DEMO_FORMAT,
  POSITION_EVERY_SECONDS,
  TRADE_SECONDS,
  type DemoBlind,
  type DemoDamage,
  type DemoDoc,
  type DemoKill,
  type DemoPlayer,
  type DemoPositions,
  type DemoRound,
  type DemoUtility,
  type Side,
  type Team,
  type UtilityKind,
  type Vec,
} from "./format";

/** One game event as demoparser2's parseEvents gives it. */
export type RawEvent = { event_name: string; tick: number } & Record<string, unknown>;

/** One row of demoparser2's parseTicks, with the props `TICK_PROPS` names. */
export interface RawTick {
  tick: number;
  steamid?: string | null;
  name?: string | null;
  team_num?: number | null;
  is_alive?: boolean | null;
  X?: number | null;
  Y?: number | null;
  last_place_name?: string | null;
}

export interface RawDemo {
  header: Record<string, string | undefined>;
  events: RawEvent[];
  ticks: RawTick[];
}

/** The events the builder reads; the agent asks demoparser2 for these, in one pass. */
export const EVENT_NAMES = [
  "begin_new_match",
  "round_freeze_end",
  "round_end",
  "round_officially_ended",
  "player_death",
  "player_hurt",
  "player_blind",
  "smokegrenade_detonate",
  "flashbang_detonate",
  "hegrenade_detonate",
  "inferno_startburn",
  "bomb_planted",
  "bomb_defused",
  "bomb_exploded",
] as const;
/** Player props added to each event (attacker_*, user_*, assister_*). */
export const EVENT_PLAYER_PROPS = ["X", "Y", "Z", "last_place_name", "team_num"];
/** Game props added to each event. */
export const EVENT_OTHER_PROPS = ["total_rounds_played", "is_warmup_period"];
/** Props read at the position ticks. */
export const TICK_PROPS = ["X", "Y", "last_place_name", "is_alive", "team_num"];

export const CS2_TICKRATE = 64;

const UTILITY: Record<string, UtilityKind> = {
  smokegrenade_detonate: "smoke",
  flashbang_detonate: "flash",
  hegrenade_detonate: "he",
  inferno_startburn: "molotov",
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const sideOf = (teamNum: unknown): Side | null =>
  teamNum === 3 ? "CT" : teamNum === 2 ? "T" : null;
const round1 = (x: number) => Math.round(x * 10) / 10;
const vec = (e: RawEvent, prefix: string): Vec | null => {
  const x = num(e[`${prefix}X`]);
  const y = num(e[`${prefix}Y`]);
  const z = num(e[`${prefix}Z`]);
  return x === null || y === null || z === null
    ? null
    : [Math.round(x), Math.round(y), Math.round(z)];
};
/** A player's key: the SteamID64, or the bot's name. */
const keyOf = (steamId: unknown, name: unknown): string | null => {
  const id = str(steamId);
  if (id && /^\d{17}$/.test(id)) return id;
  const n = str(name);
  return n ? `bot:${n}` : null;
};

interface Window {
  n: number;
  /** Freeze end: the round's time 0. */
  start: number;
  /** The round was won. */
  end: number;
  /** The next round's events start after this (round_officially_ended), or the demo ends. */
  close: number;
  winner: Side | null;
  reason: string;
}

/** The match's rounds, warmup and restarts left out, each with its ticks. */
export function roundWindows(events: RawEvent[]): Window[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const starts = sorted.filter((e) => e.event_name === "begin_new_match");
  const from = starts.length ? starts[starts.length - 1]!.tick : -1;
  const live = sorted.filter((e) => e.tick >= from && e.is_warmup_period !== true);
  const freezes = live.filter((e) => e.event_name === "round_freeze_end").map((e) => e.tick);
  const closes = live.filter((e) => e.event_name === "round_officially_ended").map((e) => e.tick);
  const rounds: Window[] = [];
  for (const e of live.filter((x) => x.event_name === "round_end")) {
    const start = [...freezes].reverse().find((t) => t <= e.tick);
    if (start === undefined) continue;
    // A restored round (a backup loaded) plays a round number again: the new one wins.
    const n = num(e.total_rounds_played) ?? rounds.length + 1;
    // A demo started late numbers its first round as the game does.
    while (rounds.length && rounds[rounds.length - 1]!.n >= n) rounds.pop();
    const winner = e.winner === "CT" || e.winner === "T" ? e.winner : sideOf(e.winner);
    rounds.push({
      n,
      start,
      end: e.tick,
      close: closes.find((t) => t >= e.tick) ?? freezes.find((t) => t > e.tick) ?? Infinity,
      winner,
      reason: (str(e.reason) ?? "unknown").slice(0, 32),
    });
  }
  for (const [i, w] of rounds.entries()) {
    const next = rounds[i + 1];
    if (next && w.close > next.start) w.close = next.start;
  }
  return rounds;
}

/** The ticks to read positions at: every few seconds from each round's freeze end to its end. */
export function positionTicks(events: RawEvent[], tickrate = CS2_TICKRATE): number[] {
  const step = POSITION_EVERY_SECONDS * tickrate;
  const out: number[] = [];
  for (const w of roundWindows(events)) for (let t = w.start; t <= w.end; t += step) out.push(t);
  return out;
}

export function buildDemo(raw: RawDemo, tickrate = CS2_TICKRATE): DemoDoc {
  const windows = roundWindows(raw.events);
  const roundAt = (tick: number) => windows.find((w) => tick >= w.start && tick <= w.close);
  const secs = (w: Window, tick: number) => round1((tick - w.start) / tickrate);

  // Each player's side in each round: from the positions at freeze end, else from their events.
  const sides = new Map<string, Map<number, Side>>();
  const names = new Map<string, string>();
  const note = (key: string | null, name: unknown, n: number | undefined, side: Side | null) => {
    if (!key) return;
    if (!names.has(key) || !key.startsWith("bot:")) {
      const nm = str(name);
      if (nm) names.set(key, nm.slice(0, 64));
    }
    if (n === undefined || !side) return;
    const m = sides.get(key) ?? new Map<number, Side>();
    if (!m.has(n)) m.set(n, side);
    sides.set(key, m);
  };
  for (const t of [...raw.ticks].sort((a, b) => a.tick - b.tick)) {
    const w = windows.find((x) => x.start === t.tick);
    if (w) note(keyOf(t.steamid, t.name), t.name, w.n, sideOf(t.team_num));
  }
  for (const e of raw.events) {
    const w = roundAt(e.tick);
    if (!w) continue;
    for (const p of ["user_", "attacker_", "assister_"])
      note(keyOf(e[`${p}steamid`], e[`${p}name`]), e[`${p}name`], w.n, sideOf(e[`${p}team_num`]));
  }

  // Team 0 started on CT. Later rounds: the side most of team 0 is on, so a halftime swap follows.
  const firstRound = (key: string) => Math.min(...sides.get(key)!.keys());
  const team = new Map<string, Team>();
  const ctTeam = new Map<number, Team>();
  const known = [...sides.keys()];
  if (windows.length) ctTeam.set(windows[0]!.n, 0);
  for (const w of windows) {
    if (!ctTeam.has(w.n)) {
      let vote = 0;
      for (const [k, t] of team) {
        const s = sides.get(k)?.get(w.n);
        if (s) vote += (s === "CT") === (t === 0) ? 1 : -1;
      }
      const prev = ctTeam.get(w.n - 1) ?? 0;
      ctTeam.set(w.n, vote > 0 ? 0 : vote < 0 ? 1 : prev);
    }
    for (const k of known) {
      if (team.has(k) || firstRound(k) !== w.n) continue;
      const s = sides.get(k)!.get(w.n)!;
      const ct = ctTeam.get(w.n)!;
      team.set(k, s === "CT" ? ct : ((1 - ct) as Team));
    }
  }
  const order = [...team.keys()].sort(
    (a, b) => team.get(a)! - team.get(b)! || (names.get(a) ?? a).localeCompare(names.get(b) ?? b),
  );
  const index = new Map(order.map((k, i) => [k, i]));
  const players: DemoPlayer[] = order.map((k) => ({
    steamId: k.startsWith("bot:") ? null : k,
    name: names.get(k) ?? k.replace(/^bot:/, ""),
    team: team.get(k)!,
  }));
  const who = (e: RawEvent, p: string) => {
    const k = keyOf(e[`${p}steamid`], e[`${p}name`]);
    return k === null ? null : (index.get(k) ?? null);
  };
  const sideIn = (i: number, n: number): Side | null => {
    const ct = ctTeam.get(n);
    return ct === undefined ? null : players[i]!.team === ct ? "CT" : "T";
  };

  // Rounds, with the score after each.
  const score: [number, number] = [0, 0];
  const rounds: DemoRound[] = windows.map((w) => {
    const ct = ctTeam.get(w.n) ?? 0;
    if (w.winner) score[w.winner === "CT" ? ct : 1 - ct]! += 1;
    return {
      n: w.n,
      winner: w.winner,
      reason: w.reason,
      ctTeam: ct,
      score: [score[0], score[1]],
      length: secs(w, w.end),
      bomb: null,
    };
  });
  const roundOf = new Map(rounds.map((r) => [r.n, r]));

  const kills: DemoKill[] = [];
  const damage = new Map<string, DemoDamage>();
  const health = new Map<string, number>();
  const utility: DemoUtility[] = [];
  const blinds: DemoBlind[] = [];
  for (const e of [...raw.events].sort((a, b) => a.tick - b.tick)) {
    const w = roundAt(e.tick);
    if (!w) continue;
    const t = secs(w, e.tick);
    switch (e.event_name) {
      case "player_death": {
        const victim = who(e, "user_");
        const victimAt = vec(e, "user_");
        if (victim === null || !victimAt) break;
        let killer = who(e, "attacker_");
        if (killer === victim) killer = null;
        const pen = num(e.penetrated);
        kills.push({
          r: w.n,
          t,
          killer,
          victim,
          assister: who(e, "assister_"),
          flashAssist: e.assistedflash === true,
          weapon: (str(e.weapon) ?? "world").slice(0, 32),
          headshot: e.headshot === true,
          wallbang: pen !== null && pen > 0,
          throughSmoke: e.thrusmoke === true,
          blind: e.attackerblind === true,
          noScope: e.noscope === true,
          inAir: e.attackerinair === true,
          killerAt: killer === null ? null : vec(e, "attacker_"),
          victimAt,
          killerPlace: killer === null ? null : str(e.attacker_last_place_name),
          victimPlace: str(e.user_last_place_name),
          afterEnd: e.tick > w.end,
          trade: false,
          traded: false,
        });
        break;
      }
      case "player_hurt": {
        const victim = who(e, "user_");
        if (victim === null) break;
        const hk = `${w.n}:${victim}`;
        const before = health.get(hk) ?? 100;
        const left = num(e.health);
        const hp = Math.max(0, Math.min(num(e.dmg_health) ?? 0, before));
        if (left !== null) health.set(hk, left);
        const attacker = who(e, "attacker_");
        const weapon = (str(e.weapon) ?? "world").slice(0, 32);
        const key = `${w.n}:${attacker}:${victim}:${weapon}`;
        const d = damage.get(key) ?? { r: w.n, attacker, victim, weapon, hp: 0, armor: 0, hits: 0 };
        d.hp += hp;
        d.armor += Math.max(0, num(e.dmg_armor) ?? 0);
        d.hits += 1;
        damage.set(key, d);
        break;
      }
      case "player_blind": {
        const by = who(e, "attacker_");
        const victim = who(e, "user_");
        const s = num(e.blind_duration);
        if (by === null || victim === null || s === null) break;
        blinds.push({ r: w.n, t, by, victim, seconds: round1(Math.min(30, Math.max(0, s))) });
        break;
      }
      case "bomb_planted":
      case "bomb_defused":
      case "bomb_exploded": {
        const r = roundOf.get(w.n)!;
        r.bomb ??= {
          plantedAt: null,
          site: null,
          planter: null,
          defusedAt: null,
          defuser: null,
          exploded: false,
        };
        if (e.event_name === "bomb_planted") {
          const placeName = str(e.user_last_place_name) ?? "";
          r.bomb.plantedAt = t;
          r.bomb.planter = who(e, "user_");
          r.bomb.site = /site\s*a\b|bombsitea/i.test(placeName)
            ? "A"
            : /site\s*b\b|bombsiteb/i.test(placeName)
              ? "B"
              : null;
        } else if (e.event_name === "bomb_defused") {
          r.bomb.defusedAt = t;
          r.bomb.defuser = who(e, "user_");
        } else r.bomb.exploded = true;
        break;
      }
      default: {
        const kind = UTILITY[e.event_name];
        if (!kind) break;
        const by = who(e, "user_");
        const x = num(e.x);
        const y = num(e.y);
        const z = num(e.z);
        if (by === null || x === null || y === null || z === null) break;
        utility.push({
          r: w.n,
          t,
          by,
          kind,
          at: [Math.round(x), Math.round(y), Math.round(z)],
          byPlace: str(e.user_last_place_name),
        });
      }
    }
  }
  markTrades(kills, (i, n) => sideIn(i, n));

  // Positions every few seconds; null for a player who is dead or not in the row.
  const positions: DemoPositions[] = [];
  const byTick = new Map<number, RawTick[]>();
  for (const t of raw.ticks) byTick.set(t.tick, [...(byTick.get(t.tick) ?? []), t]);
  for (const w of windows) {
    for (let tick = w.start; tick <= w.end; tick += POSITION_EVERY_SECONDS * tickrate) {
      const rows = byTick.get(tick);
      if (!rows) continue;
      const at: DemoPositions["at"] = players.map(() => null);
      for (const row of rows) {
        const i = index.get(keyOf(row.steamid, row.name) ?? "");
        const x = num(row.X);
        const y = num(row.Y);
        if (i === undefined || row.is_alive !== true || x === null || y === null) continue;
        at[i] = [Math.round(x), Math.round(y), (str(row.last_place_name) ?? "").slice(0, 48)];
      }
      positions.push({ r: w.n, t: secs(w, tick), at });
    }
  }

  const patch = Number(raw.header.patch_version);
  return {
    format: DEMO_FORMAT,
    map: (raw.header.map_name ?? "unknown").slice(0, 64),
    server: (raw.header.server_name ?? "").slice(0, 128),
    patch: Number.isInteger(patch) && patch >= 0 ? patch : null,
    tickrate,
    players,
    rounds,
    kills,
    damage: [...damage.values()],
    utility,
    blinds,
    positions,
  };
}

/**
 * Trades: a death is traded when a teammate of the victim kills the killer within TRADE_SECONDS, in
 * the same round. Marks both kills. Team kills are never part of a trade.
 */
export function markTrades(
  kills: DemoKill[],
  side: (player: number, round: number) => Side | null,
) {
  for (const [i, k] of kills.entries()) {
    if (k.killer === null) continue;
    const vs = side(k.victim, k.r);
    if (!vs || side(k.killer, k.r) === vs) continue;
    for (const later of kills.slice(i + 1)) {
      if (later.r !== k.r || later.t - k.t > TRADE_SECONDS) break;
      if (later.victim !== k.killer || later.killer === null || later.killer === k.victim) continue;
      if (side(later.killer, k.r) !== vs) continue;
      k.traded = true;
      later.trade = true;
      break;
    }
  }
}
