// Figures from a DemoDoc by rules (6.2): one player's line for the match and the match's result. The
// server keeps the line on the match; 6.3's dashboard and 6.4's coach read it, split by map and side.
import type { DemoDoc, Side, Team } from "./format";

const UTILITY_WEAPONS = new Set(["hegrenade", "inferno", "molotov", "incgrenade"]);

export const sideIn = (doc: DemoDoc, player: number, round: number): Side | null => {
  const r = doc.rounds.find((x) => x.n === round);
  const p = doc.players[player];
  if (!r || !p) return null;
  return p.team === r.ctTeam ? "CT" : "T";
};

export const findPlayer = (doc: DemoDoc, steamId: string): number =>
  doc.players.findIndex((p) => p.steamId === steamId);

export interface DemoLine {
  rounds: number;
  kills: number;
  deaths: number;
  assists: number;
  kd: number;
  adr: number;
  hs: number;
  hsPct: number;
  /** Share of rounds with a kill, an assist, survival or a traded death, in %. */
  kast: number;
  openingKills: number;
  openingDeaths: number;
  /** Kills that avenged a teammate. */
  tradeKills: number;
  /** Deaths a teammate avenged. */
  tradedDeaths: number;
  /** Rounds where the player was the last one alive on their side against at least one enemy. */
  clutches: number;
  clutchesWon: number;
  k3: number;
  k4: number;
  k5: number;
  utilityDamage: number;
  enemiesFlashed: number;
  flashAssists: number;
}

/** The player's line, counted on the rounds `only` keeps (every round by default). */
export function demoLine(
  doc: DemoDoc,
  player: number,
  only: (round: number, side: Side) => boolean = () => true,
): DemoLine {
  const team = doc.players[player]!.team;
  const enemy = (i: number | null) => i !== null && doc.players[i]?.team !== team;
  const rounds = doc.rounds.filter((r) => only(r.n, r.ctTeam === team ? "CT" : "T"));
  const kept = new Set(rounds.map((r) => r.n));
  const kills = doc.kills.filter((k) => kept.has(k.r));
  const line: DemoLine = {
    rounds: rounds.length,
    kills: 0,
    deaths: 0,
    assists: 0,
    kd: 0,
    adr: 0,
    hs: 0,
    hsPct: 0,
    kast: 0,
    openingKills: 0,
    openingDeaths: 0,
    tradeKills: 0,
    tradedDeaths: 0,
    clutches: 0,
    clutchesWon: 0,
    k3: 0,
    k4: 0,
    k5: 0,
    utilityDamage: 0,
    enemiesFlashed: 0,
    flashAssists: 0,
  };
  let damage = 0;
  let kastRounds = 0;
  for (const r of rounds) {
    const rk = kills.filter((k) => k.r === r.n);
    const mine = rk.filter((k) => k.killer === player && enemy(k.victim));
    const died = rk.find((k) => k.victim === player);
    const assisted = rk.some(
      (k) => k.assister === player && enemy(k.victim) && k.killer !== player,
    );
    line.kills += mine.length;
    line.hs += mine.filter((k) => k.headshot).length;
    line.tradeKills += mine.filter((k) => k.trade).length;
    if (died) line.deaths += 1;
    if (died?.traded) line.tradedDeaths += 1;
    line.assists += rk.filter(
      (k) => k.assister === player && enemy(k.victim) && k.killer !== player,
    ).length;
    line.flashAssists += rk.filter(
      (k) => k.assister === player && k.flashAssist && enemy(k.victim),
    ).length;
    if (mine.length >= 5) line.k5 += 1;
    else if (mine.length === 4) line.k4 += 1;
    else if (mine.length === 3) line.k3 += 1;
    if (mine.length || assisted || !died || died.traded) kastRounds += 1;

    // The opening duel: the round's first kill between enemies.
    const first = rk.find(
      (k) => !k.afterEnd && k.killer !== null && enemy(k.victim) !== enemy(k.killer),
    );
    if (first?.killer === player) line.openingKills += 1;
    if (first?.victim === player) line.openingDeaths += 1;

    // A clutch: the player is the last alive on their side with enemies still standing.
    const alive = new Set(startAlive(doc, r.n));
    let clutch = false;
    for (const k of rk) {
      if (k.afterEnd) break;
      alive.delete(k.victim);
      if (!alive.has(player)) break;
      const mates = [...alive].filter((i) => doc.players[i]!.team === team).length;
      const foes = [...alive].filter((i) => doc.players[i]!.team !== team).length;
      if (mates === 1 && foes >= 1) {
        clutch = true;
        break;
      }
    }
    if (clutch) {
      line.clutches += 1;
      if (r.winner && (r.ctTeam === team) === (r.winner === "CT")) line.clutchesWon += 1;
    }
  }
  for (const d of doc.damage) {
    if (!kept.has(d.r) || d.attacker !== player || !enemy(d.victim)) continue;
    damage += d.hp;
    if (UTILITY_WEAPONS.has(d.weapon)) line.utilityDamage += d.hp;
  }
  line.enemiesFlashed = doc.blinds.filter(
    (b) => kept.has(b.r) && b.by === player && enemy(b.victim) && b.seconds >= 1,
  ).length;
  const n = rounds.length || 1;
  line.adr = Math.round((damage / n) * 10) / 10;
  line.kd = Math.round((line.kills / Math.max(1, line.deaths)) * 100) / 100;
  line.hsPct = line.kills ? Math.round((line.hs / line.kills) * 100) : 0;
  line.kast = rounds.length ? Math.round((kastRounds / rounds.length) * 100) : 0;
  return line;
}

/** Who was alive at the round's start: the first positions taken, else every player. */
function startAlive(doc: DemoDoc, round: number): number[] {
  const first = doc.positions.find((p) => p.r === round);
  if (!first) return doc.players.map((_, i) => i);
  return first.at.flatMap((x, i) => (x ? [i] : []));
}

export interface DemoResult {
  map: string;
  result: "win" | "loss" | "tie" | null;
  /** Own side first, such as "13-4". */
  score: string | null;
  /** The side the player started on. */
  startSide: Side;
}

export function demoResult(doc: DemoDoc, player: number): DemoResult {
  const team: Team = doc.players[player]!.team;
  const last = doc.rounds[doc.rounds.length - 1];
  const own = last?.score[team] ?? null;
  const other = last?.score[1 - team] ?? null;
  return {
    map: doc.map,
    result:
      own === null || other === null ? null : own > other ? "win" : own < other ? "loss" : "tie",
    score: own === null || other === null ? null : `${own}-${other}`,
    startSide: team === 0 ? "CT" : "T",
  };
}
