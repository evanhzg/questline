// The headline figures of each game (7.7), as Home shows them: what a friend sees of a game you share
// with them, and what your own game page shows beside theirs.
import { completion, earnedTrophies, LINES, TROPHIES } from "@questline/gta6";
import { buildGraph, evaluate, GATES, ref, WEAPONS } from "@questline/mw4";
import { MC_PACKS } from "@questline/minecraft";
import { asAccount, type Db } from "@questline/db";
import { atmonsBook, atmonsDone, tally } from "./atmons";
import { camoState } from "./camos";
import { gta6State } from "./gta6";

export interface GameSummary {
  gameKey: string;
  label: string;
  /** The headline count, of `of`, in `unit`: 12 of 33 Gold. */
  n: number;
  of: number;
  unit: string;
  /** One line under it, as on Home. */
  note: string;
  /** When a play session of this game last started. */
  lastPlayed: string | null;
}

/** Every game the account can share, in Home's order. */
export const GAMES: { key: string; label: string; href: string }[] = [
  { key: "mw4", label: "COD MW4", href: "/camos" },
  { key: "gta6", label: "GTA 6", href: "/gta6" },
  ...MC_PACKS.map((p) => ({ key: p.key, label: p.name, href: p.href })),
];

export const gameLabel = (key: string) => GAMES.find((g) => g.key === key)?.label ?? key;

async function lastPlayed(db: Db, accountId: string) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.playSession.groupBy({
      by: ["gameKey"],
      where: { accountId, gameKey: { not: null } },
      _max: { startedAt: true },
    }),
  );
  return new Map(rows.map((r) => [r.gameKey!, r._max.startedAt?.toISOString() ?? null]));
}

/** The figures of the games named (default: all), one per game. */
export async function gameSummaries(
  db: Db,
  accountId: string,
  keys: readonly string[] = GAMES.map((g) => g.key),
): Promise<GameSummary[]> {
  const want = new Set(keys);
  const played = await lastPlayed(db, accountId);
  const out: GameSummary[] = [];
  for (const g of GAMES) {
    if (!want.has(g.key)) continue;
    const base = { gameKey: g.key, label: g.label, lastPlayed: played.get(g.key) ?? null };
    if (g.key === "mw4") {
      const done = new Set((await camoState(db, accountId)).done);
      const platinums = evaluate(buildGraph(), done).get(ref.platinumGate)?.have ?? 0;
      out.push({
        ...base,
        n: WEAPONS.filter((w) => done.has(ref.gold(w.id))).length,
        of: WEAPONS.length,
        unit: "Gold",
        note: `${platinums} of ${GATES.harmonicBreak.count} Platinums toward Harmonic Break`,
      });
    } else if (g.key === "gta6") {
      const gta = await gta6State(db, accountId);
      const result = completion(gta.counters);
      out.push({
        ...base,
        n: result.percent,
        of: 100,
        unit: "%",
        note: `${result.lines.filter((l) => l.done).length} of ${LINES.length} lines, ${
          earnedTrophies(gta.counters, gta.trophies).size
        } of ${TROPHIES.length} trophies`,
      });
    } else {
      const pack = MC_PACKS.find((p) => p.key === g.key)!;
      const book = await atmonsBook(db, pack.key);
      const count = book
        ? tally(book.chapters, await atmonsDone(db, accountId, book.pack.id, pack.key))
        : { done: 0, required: 0, optionalDone: 0 };
      out.push({
        ...base,
        n: count.done,
        of: count.required,
        unit: pack.kind === "vanilla" ? "advancements" : "quests",
        note: count.optionalDone ? `and ${count.optionalDone} optional` : "",
      });
    }
  }
  return out;
}
