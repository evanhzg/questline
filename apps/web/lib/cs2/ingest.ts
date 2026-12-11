// CS2 ingest (6.1): each member's FACEIT matches, read on their own (hourly, owner's choice). The web server's
// poller (poller.ts) calls checkAccount for each member in turn, as that member (row-level security).
// Network calls run outside database transactions; writes are short.
import { asAccount, type Db } from "@questline/db";
import { faceit, type Fetch } from "./clients";

export const ELO_SERIES = "cs2:faceit_elo";
/** The first check reads this far back on FACEIT. */
const FIRST_LOOK_DAYS = 90;
/** A check reads at most this many new matches per source; the rest come at the next. */
const MAX_NEW = 20;

export interface Sources {
  faceitKey?: string;
  leetifyKey?: string;
  fetch?: Fetch;
}

export const envSources = (): Sources => ({
  faceitKey: process.env.FACEIT_API_KEY || undefined,
  leetifyKey: process.env.LEETIFY_API_KEY || undefined,
});

// ---------- A check ----------

export interface CheckResult {
  added: number;
  errors: string[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Looks for the member's new matches on FACEIT, and keeps them. */
export async function checkAccount(
  db: Db,
  accountId: string,
  steamId: string,
  src: Sources,
  now = new Date(),
): Promise<CheckResult> {
  const f = src.fetch ?? fetch;
  const link = await asAccount(db, accountId, (tx) =>
    tx.cs2Link.upsert({ where: { accountId }, create: { accountId }, update: {} }),
  );
  const patch: Record<string, unknown> = {};
  const errors: string[] = [];
  let added = 0;

  if (src.faceitKey) {
    try {
      const fc = faceit(src.faceitKey, f);
      const p = await fc.player(steamId);
      Object.assign(patch, {
        faceitId: p?.id ?? null,
        faceitNickname: p?.nickname ?? null,
        faceitElo: p?.elo ?? null,
        faceitLevel: p?.level ?? null,
      });
      if (p) {
        const newest = await asAccount(db, accountId, (tx) =>
          tx.cs2Match.findFirst({
            where: { accountId, source: "faceit" },
            orderBy: { playedAt: "desc" },
            select: { playedAt: true },
          }),
        );
        const from = newest
          ? new Date(newest.playedAt.getTime() - 60 * 60_000)
          : new Date(now.getTime() - FIRST_LOOK_DAYS * 86_400_000);
        const items = await fc.history(p.id, from, MAX_NEW);
        const known = new Set(
          (
            await asAccount(db, accountId, (tx) =>
              tx.cs2Match.findMany({
                where: {
                  accountId,
                  source: "faceit",
                  sourceId: { in: items.map((i) => i.matchId) },
                },
                select: { sourceId: true },
              }),
            )
          ).map((m) => m.sourceId),
        );
        const fresh = items.filter((i) => !known.has(i.matchId));
        // Oldest first, so the newest gets the Elo read now.
        fresh.sort((a, b) => a.finishedAt.getTime() - b.finishedAt.getTime());
        for (const [i, m] of fresh.entries()) {
          const line = await fc.line(m.matchId, p.id);
          const stats = { ...(line?.stats ?? {}) } as Record<string, number>;
          if (i === fresh.length - 1 && p.elo !== null) stats.eloAfter = p.elo;
          const { count } = await asAccount(db, accountId, (tx) =>
            tx.cs2Match.createMany({
              data: [
                {
                  accountId,
                  source: "faceit",
                  sourceId: m.matchId,
                  playedAt: m.finishedAt,
                  map: line?.map ?? null,
                  mode: "faceit",
                  result: line?.result ?? null,
                  score: line?.score ?? null,
                  stats,
                  meta: m.url ? { url: m.url } : undefined,
                },
              ],
              skipDuplicates: true,
            }),
          );
          added += count;
        }
        if (p.elo !== null && p.elo !== link.faceitElo)
          await asAccount(db, accountId, (tx) =>
            tx.metricSnapshot.createMany({
              data: [{ accountId, series: ELO_SERIES, value: p.elo!, at: now }],
            }),
          );
      }
    } catch (e) {
      errors.push(`FACEIT: ${message(e)}`);
    }
  }

  await asAccount(db, accountId, (tx) =>
    tx.cs2Link.update({
      where: { accountId },
      data: { ...patch, checkedAt: now, error: errors.join(" · ") || null },
    }),
  );
  return { added, errors };
}

// ---------- What the pages show ----------

export interface Cs2MatchView {
  id: string;
  source: string;
  playedAt: string;
  map: string | null;
  mode: string | null;
  result: string | null;
  score: string | null;
  stats: Record<string, number> | null;
  url: string | null;
  /** The member's line from the match's demo (6.2), when the desktop agent read it. */
  demo: { rounds: number; kast: number; openingKills: number; openingDeaths: number } | null;
}

export interface Cs2View {
  sources: { faceit: boolean; leetify: boolean };
  faceit: { nickname: string; elo: number | null; level: number | null } | null;
  checkedAt: string | null;
  error: string | null;
  matches: Cs2MatchView[];
}

export async function loadCs2(
  db: Db,
  accountId: string,
  src = envSources(),
  take = 20,
): Promise<Cs2View> {
  const [link, matches] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.cs2Link.findUnique({ where: { accountId } }),
      tx.cs2Match.findMany({
        where: { accountId },
        orderBy: { playedAt: "desc" },
        take,
        include: { demo: { select: { rounds: true, line: true } } },
      }),
    ]),
  );
  return {
    sources: { faceit: !!src.faceitKey, leetify: !!src.leetifyKey },
    faceit:
      link?.faceitId && link.faceitNickname
        ? { nickname: link.faceitNickname, elo: link.faceitElo, level: link.faceitLevel }
        : null,
    checkedAt: link?.checkedAt?.toISOString() ?? null,
    error: link?.error ?? null,
    matches: matches.map((m) => ({
      id: m.id,
      source: m.source,
      playedAt: m.playedAt.toISOString(),
      map: m.map,
      mode: m.mode,
      result: m.result,
      score: m.score,
      stats: (m.stats as Record<string, number> | null) ?? null,
      url: ((m.meta as { url?: string } | null)?.url as string | undefined) ?? null,
      demo: m.demo
        ? (() => {
            const l = m.demo.line as Record<string, number>;
            return {
              rounds: m.demo.rounds,
              kast: l.kast ?? 0,
              openingKills: l.openingKills ?? 0,
              openingDeaths: l.openingDeaths ?? 0,
            };
          })()
        : null,
    })),
  };
}
