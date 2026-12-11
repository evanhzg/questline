// CS2 ingest (6.1): each member's matches, read on their own after each game. The web server's
// poller (poller.ts) calls checkAccount for each member in turn, as that member (row-level security).
// Network calls run outside database transactions; writes are short.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { asAccount, type Db } from "@questline/db";
import { faceit, nextShareCode, SourceError, type Fetch } from "./clients";
import { AUTH_CODE_RE, decodeShareCode, SHARE_CODE_RE } from "./sharecode";

export const ELO_SERIES = "cs2:faceit_elo";
/** The first check reads this far back on FACEIT. */
const FIRST_LOOK_DAYS = 30;
/** A check reads at most this many new matches per source; the rest come at the next. */
const MAX_NEW = 20;

export interface Sources {
  faceitKey?: string;
  steamKey?: string;
  leetifyKey?: string;
  fetch?: Fetch;
}

export const envSources = (): Sources => ({
  faceitKey: process.env.FACEIT_API_KEY || undefined,
  steamKey: process.env.STEAM_WEB_API_KEY || undefined,
  leetifyKey: process.env.LEETIFY_API_KEY || undefined,
});

export class Cs2Error extends Error {}

// ---------- The Steam authentication code, encrypted at rest ----------

const codeKey = () => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", secret, "questline", "cs2 steam auth code", 32));
};

export function sealCode(code: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", codeKey(), iv);
  const body = Buffer.concat([c.update(code, "utf8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), body]
    .map((x) => (typeof x === "string" ? x : x.toString("base64url")))
    .join(".");
}

/** Null when it cannot be opened (the server secret changed): the member pastes it again. */
export function openCode(sealed: string): string | null {
  try {
    const [v, iv, tag, body] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || !body) return null;
    const d = createDecipheriv("aes-256-gcm", codeKey(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- A check ----------

export interface CheckResult {
  added: number;
  errors: string[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Looks for the member's new matches on FACEIT and Steam, and keeps them. */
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

  const authCode = link.steamAuthCode ? openCode(link.steamAuthCode) : null;
  if (src.steamKey && link.steamAuthCode && !authCode)
    errors.push("Steam: paste your match history authentication code again.");
  if (src.steamKey && authCode && link.steamShareCode) {
    let known = link.steamShareCode;
    try {
      for (let i = 0; i < MAX_NEW; i++) {
        const next = await nextShareCode(src.steamKey, steamId, authCode, known, f);
        if (!next || !SHARE_CODE_RE.test(next)) break;
        const { count } = await asAccount(db, accountId, (tx) =>
          tx.cs2Match.createMany({
            data: [
              {
                accountId,
                source: "valve",
                sourceId: next,
                // Steam's codes carry no date: the time it was found, a few minutes after the match.
                playedAt: now,
                timeExact: false,
                meta: { ...decodeShareCode(next) },
              },
            ],
            skipDuplicates: true,
          }),
        );
        added += count;
        known = next;
      }
    } catch (e) {
      errors.push(`Steam: ${message(e)}`);
    }
    patch.steamShareCode = known;
  }

  await asAccount(db, accountId, (tx) =>
    tx.cs2Link.update({
      where: { accountId },
      data: { ...patch, checkedAt: now, error: errors.join(" · ") || null },
    }),
  );
  return { added, errors };
}

// ---------- Settings ----------

/**
 * Saves the member's Steam codes, after asking Steam whether they work (when the server has a key).
 * The authentication code is kept encrypted and never sent back.
 */
export async function saveSteamCodes(
  db: Db,
  accountId: string,
  steamId: string,
  input: { authCode: string; shareCode: string },
  src: Sources,
) {
  const authCode = input.authCode.trim().toUpperCase();
  const shareCode = input.shareCode.trim();
  if (!AUTH_CODE_RE.test(authCode))
    throw new Cs2Error("The authentication code looks like AAAA-AAAAA-AAAA.");
  if (!SHARE_CODE_RE.test(shareCode))
    throw new Cs2Error("A match share code looks like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx.");
  if (src.steamKey) {
    try {
      await nextShareCode(src.steamKey, steamId, authCode, shareCode, src.fetch ?? fetch);
    } catch (e) {
      if (e instanceof SourceError && !e.transient) throw new Cs2Error(e.message);
      // Steam down: keep them; the next check says if they fail.
    }
  }
  await asAccount(db, accountId, (tx) =>
    tx.cs2Link.upsert({
      where: { accountId },
      create: { accountId, steamAuthCode: sealCode(authCode), steamShareCode: shareCode },
      // Checked again at the poller's next minute.
      update: {
        steamAuthCode: sealCode(authCode),
        steamShareCode: shareCode,
        checkedAt: null,
        error: null,
      },
    }),
  );
}

export const forgetSteamCodes = (db: Db, accountId: string) =>
  asAccount(db, accountId, (tx) =>
    tx.cs2Link.updateMany({
      where: { accountId },
      data: { steamAuthCode: null, steamShareCode: null, error: null },
    }),
  );

// ---------- What the pages show ----------

export interface Cs2MatchView {
  id: string;
  source: string;
  playedAt: string;
  timeExact: boolean;
  map: string | null;
  mode: string | null;
  result: string | null;
  score: string | null;
  stats: Record<string, number> | null;
  url: string | null;
}

export interface Cs2View {
  sources: { faceit: boolean; steam: boolean; leetify: boolean };
  faceit: { nickname: string; elo: number | null; level: number | null } | null;
  steam: { linked: boolean; shareCode: string | null };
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
      tx.cs2Match.findMany({ where: { accountId }, orderBy: { playedAt: "desc" }, take }),
    ]),
  );
  return {
    sources: { faceit: !!src.faceitKey, steam: !!src.steamKey, leetify: !!src.leetifyKey },
    faceit:
      link?.faceitId && link.faceitNickname
        ? { nickname: link.faceitNickname, elo: link.faceitElo, level: link.faceitLevel }
        : null,
    steam: { linked: !!link?.steamAuthCode, shareCode: link?.steamShareCode ?? null },
    checkedAt: link?.checkedAt?.toISOString() ?? null,
    error: link?.error ?? null,
    matches: matches.map((m) => ({
      id: m.id,
      source: m.source,
      playedAt: m.playedAt.toISOString(),
      timeExact: m.timeExact,
      map: m.map,
      mode: m.mode,
      result: m.result,
      score: m.score,
      stats: (m.stats as Record<string, number> | null) ?? null,
      url: ((m.meta as { url?: string } | null)?.url as string | undefined) ?? null,
    })),
  };
}
