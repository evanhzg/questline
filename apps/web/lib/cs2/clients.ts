// The CS2 sources of 6.1. Each takes a fetch so tests run on recorded answers. Keys come from the
// server's environment; a missing key turns its source off. Steam's match codes were left out
// (owner's choice, 2026-12-11).
//   FACEIT Data API v4: open.faceit.com/data/v4, Bearer server key.
//   Leetify public API: api-public.cs-prod.leetify.com, Bearer key. Its developer rules: cache at
//   most 8 hours, keep no history, show "Data Provided by Leetify" and its numbers unchanged.

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class SourceError extends Error {
  constructor(
    message: string,
    /** Worth trying again later (rate limit, outage), as against a wrong code. */
    readonly transient = true,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 8000;
const get = (f: Fetch, url: string, headers: Record<string, string> = {}) =>
  f(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" }).catch((e) => {
    throw new SourceError(`network: ${e instanceof Error ? e.message : String(e)}`);
  });

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : null;
};

// ---------- FACEIT ----------

const FACEIT = "https://open.faceit.com/data/v4";

export interface FaceitPlayer {
  id: string;
  nickname: string;
  elo: number | null;
  level: number | null;
}

export interface FaceitHistoryItem {
  matchId: string;
  finishedAt: Date;
  url: string | null;
}

export interface FaceitLine {
  map: string | null;
  result: "win" | "loss" | null;
  score: string | null;
  stats: Record<string, number>;
}

export function faceit(key: string, f: Fetch = fetch) {
  const call = async (path: string) => {
    const res = await get(f, FACEIT + path, { Authorization: `Bearer ${key}` });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403)
      throw new SourceError("FACEIT refused the server key.", false);
    if (!res.ok) throw new SourceError(`FACEIT answered ${res.status}.`);
    return (await res.json()) as Record<string, unknown>;
  };
  return {
    /** The member's FACEIT player, found from their Steam ID; null when they have none for CS2. */
    async player(steamId: string): Promise<FaceitPlayer | null> {
      const p = await call(`/players?game=cs2&game_player_id=${encodeURIComponent(steamId)}`);
      if (!p || typeof p.player_id !== "string") return null;
      const cs2 = ((p.games as Record<string, Record<string, unknown>> | undefined) ?? {}).cs2;
      if (!cs2) return null;
      return {
        id: p.player_id,
        nickname: String(p.nickname ?? ""),
        elo: num(cs2.faceit_elo),
        level: num(cs2.skill_level),
      };
    },
    /** Finished matches since `from`, newest first, at most `limit`. */
    async history(playerId: string, from: Date, limit = 20): Promise<FaceitHistoryItem[]> {
      const q = `game=cs2&from=${Math.floor(from.getTime() / 1000)}&offset=0&limit=${limit}`;
      const h = await call(`/players/${encodeURIComponent(playerId)}/history?${q}`);
      const items = (h?.items as Record<string, unknown>[] | undefined) ?? [];
      return items
        .filter((m) => typeof m.match_id === "string" && (m.status ?? "finished") === "finished")
        .map((m) => ({
          matchId: m.match_id as string,
          finishedAt: new Date((num(m.finished_at) ?? num(m.started_at) ?? 0) * 1000),
          url: typeof m.faceit_url === "string" ? m.faceit_url.replace("{lang}", "en") : null,
        }))
        .filter((m) => m.finishedAt.getTime() > 0);
    },
    /** The member's own line in a match; null when the match has no stats (cancelled). */
    async line(matchId: string, playerId: string): Promise<FaceitLine | null> {
      const s = await call(`/matches/${encodeURIComponent(matchId)}/stats`);
      const round = (s?.rounds as Record<string, unknown>[] | undefined)?.[0];
      if (!round) return null;
      return faceitLine(round, playerId);
    },
  };
}

const FACEIT_STATS: Record<string, string> = {
  Kills: "kills",
  Deaths: "deaths",
  Assists: "assists",
  "K/D Ratio": "kd",
  "K/R Ratio": "kr",
  Headshots: "hs",
  "Headshots %": "hsPct",
  MVPs: "mvps",
  ADR: "adr",
  "Triple Kills": "k3",
  "Quadro Kills": "k4",
  "Penta Kills": "k5",
};

/** Reads one round set of FACEIT's match stats for a player. Exported for tests. */
export function faceitLine(round: Record<string, unknown>, playerId: string): FaceitLine | null {
  const teams = (round.teams as Record<string, unknown>[] | undefined) ?? [];
  const mine = teams.findIndex((t) =>
    ((t.players as Record<string, unknown>[] | undefined) ?? []).some(
      (p) => p.player_id === playerId,
    ),
  );
  if (mine < 0) return null;
  const me = ((teams[mine]!.players as Record<string, unknown>[]) ?? []).find(
    (p) => p.player_id === playerId,
  )!;
  const raw = (me.player_stats as Record<string, unknown> | undefined) ?? {};
  const stats: Record<string, number> = {};
  for (const [k, name] of Object.entries(FACEIT_STATS)) {
    const v = num(raw[k]);
    if (v !== null) stats[name] = v;
  }
  const rs = (round.round_stats as Record<string, unknown> | undefined) ?? {};
  const rounds = num(rs.Rounds);
  if (rounds !== null) stats.rounds = rounds;
  // Own side first: each team's final score, else the "13 / 9" in team order.
  const finals = teams.map((t) => num((t.team_stats as Record<string, unknown>)?.["Final Score"]));
  let score: string | null = null;
  if (finals.length === 2 && finals.every((x) => x !== null))
    score = `${finals[mine]}-${finals[1 - mine]}`;
  else if (typeof rs.Score === "string") {
    const parts = rs.Score.split("/").map((x) => x.trim());
    if (parts.length === 2) score = `${parts[mine]}-${parts[1 - mine]}`;
  }
  const r = num(raw.Result);
  return {
    map: typeof rs.Map === "string" ? rs.Map : null,
    result: r === 1 ? "win" : r === 0 ? "loss" : null,
    score,
    stats,
  };
}

// ---------- FACEIT demos (6.2) ----------

/** A match's demo files on FACEIT's storage (`demo_url` of the match); empty when none yet. */
export async function faceitDemoUrls(
  key: string,
  matchId: string,
  f: Fetch = fetch,
): Promise<string[]> {
  const res = await get(f, `${FACEIT}/matches/${encodeURIComponent(matchId)}`, {
    Authorization: `Bearer ${key}`,
  });
  if (res.status === 404) return [];
  if (res.status === 401 || res.status === 403)
    throw new SourceError("FACEIT refused the server key.", false);
  if (!res.ok) throw new SourceError(`FACEIT answered ${res.status}.`);
  const m = (await res.json()) as { demo_url?: unknown };
  return Array.isArray(m.demo_url)
    ? m.demo_url.filter((u): u is string => typeof u === "string" && u.startsWith("https://"))
    : [];
}

const FACEIT_DOWNLOADS = "https://open.faceit.com/download/v2/demos/download";

/**
 * A signed link to download one demo, from FACEIT's Downloads API. It needs its own token with the
 * Downloads API scope, which FACEIT gives on application (fce.gg/downloads-api-application).
 */
export async function faceitDemoLink(
  token: string,
  resourceUrl: string,
  f: Fetch = fetch,
): Promise<string | null> {
  const res = await f(FACEIT_DOWNLOADS, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ resource_url: resourceUrl }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  }).catch((e) => {
    throw new SourceError(`network: ${e instanceof Error ? e.message : String(e)}`);
  });
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403)
    throw new SourceError("FACEIT refused the downloads token.", false);
  if (!res.ok) throw new SourceError(`FACEIT's downloads answered ${res.status}.`);
  const url = ((await res.json()) as { payload?: { download_url?: unknown } }).payload
    ?.download_url;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

// ---------- Leetify ----------

const LEETIFY = "https://api-public.cs-prod.leetify.com";
/** Leetify's rules allow at most 8 hours; this keeps well under. */
export const LEETIFY_CACHE_MS = 6 * 60 * 60_000;

export interface LeetifyView {
  steamId: string;
  name: string | null;
  /** Leetify's own figures, shown as Leetify gives them. */
  rating: Partial<
    Record<
      "aim" | "utility" | "positioning" | "clutch" | "opening" | "ct_leetify" | "t_leetify",
      number
    >
  >;
  ranks: { premier: number | null; leetify: number | null; faceitElo: number | null };
  winrate: number | null;
  totalMatches: number | null;
  recent: {
    id: string;
    finishedAt: string;
    map: string | null;
    outcome: string | null;
    source: string | null;
    leetifyRating: number | null;
    score: number[] | null;
  }[];
  fetchedAt: string;
}

const leetifyCache = new Map<string, { at: number; view: LeetifyView | null }>();

/** The member's Leetify profile, live (cached under Leetify's 8-hour limit, in memory only). */
export async function leetifyProfile(
  key: string,
  steamId: string,
  f: Fetch = fetch,
  now = Date.now(),
): Promise<LeetifyView | null> {
  for (const [k, v] of leetifyCache) if (now - v.at > LEETIFY_CACHE_MS) leetifyCache.delete(k);
  const hit = leetifyCache.get(steamId);
  if (hit) return hit.view;
  const res = await get(f, `${LEETIFY}/v3/profile?steam64_id=${encodeURIComponent(steamId)}`, {
    Authorization: `Bearer ${key}`,
  });
  if (res.status === 429) throw new SourceError("Leetify is busy; try again in a minute.");
  if (res.status === 401) throw new SourceError("Leetify refused the server key.", false);
  let view: LeetifyView | null = null;
  if (res.ok) {
    const p = (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const rating: LeetifyView["rating"] = {};
    for (const k of [
      "aim",
      "utility",
      "positioning",
      "clutch",
      "opening",
      "ct_leetify",
      "t_leetify",
    ] as const) {
      const v = num(p.rating?.[k]);
      if (v !== null) rating[k] = v;
    }
    view = {
      steamId,
      name: typeof p.name === "string" ? p.name : null,
      rating,
      ranks: {
        premier: num(p.ranks?.premier),
        leetify: num(p.ranks?.leetify),
        faceitElo: num(p.ranks?.faceit_elo),
      },
      winrate: num(p.winrate),
      totalMatches: num(p.total_matches),
      recent: ((p.recent_matches as Record<string, unknown>[] | undefined) ?? [])
        .slice(0, 10)
        .map((m) => ({
          id: String(m.id ?? ""),
          finishedAt: String(m.finished_at ?? ""),
          map: typeof m.map_name === "string" ? m.map_name : null,
          outcome: typeof m.outcome === "string" ? m.outcome : null,
          source: typeof m.data_source === "string" ? m.data_source : null,
          leetifyRating: num(m.leetify_rating),
          score: Array.isArray(m.score) ? (m.score as unknown[]).map((x) => num(x) ?? 0) : null,
        })),
      fetchedAt: new Date(now).toISOString(),
    };
  } else if (res.status !== 404) throw new SourceError(`Leetify answered ${res.status}.`);
  leetifyCache.set(steamId, { at: now, view });
  return view;
}

/** Tests only. */
export const clearLeetifyCache = () => leetifyCache.clear();
