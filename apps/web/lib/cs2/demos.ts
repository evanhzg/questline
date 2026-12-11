// CS2 demos (6.2): the round events the desktop agent read from a match's demo on the member's PC. The
// demo itself never comes here. Each is kept once per match, under the member's account (row-level
// security), with the member's line by the demo's rules.
//   FACEIT: added to the match 6.1 read from FACEIT. Not listed yet: one FACEIT check now, else later.
//   Valve (Premier and Competitive), or FACEIT on a server without FACEIT's key: the demo makes the match.
import { asAccount, type Db } from "@questline/db";
import {
  demoDocSchema,
  demoLine,
  demoResult,
  findPlayer,
  type DemoDoc,
  type DemoLine,
} from "@questline/cs2";
import { z } from "zod";
import { faceitDemoLink, faceitDemoUrls, type Fetch } from "./clients";

export const demoInput = z.object({
  source: z.enum(["faceit", "valve"]),
  sourceId: z.union([
    z.string().regex(/^1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    z.string().regex(/^match730_\d{5,30}_\d{1,20}_\d{1,10}$/),
  ]),
  fileName: z.string().max(200),
  fileTime: z.iso.datetime(),
  doc: demoDocSchema,
});
export type DemoInput = z.infer<typeof demoInput>;

export type DemoOutcome =
  | {
      status: 201 | 200;
      body: {
        created: boolean;
        matchId: string;
        map: string;
        result: string | null;
        line: DemoLine;
      };
    }
  | { status: 202; body: { later: string } }
  | { status: 422; body: { skipped: string } };

/** The member's line as a match's stats, with FACEIT's names where they share one. */
export function lineStats(line: DemoLine): Record<string, number> {
  return {
    kills: line.kills,
    deaths: line.deaths,
    assists: line.assists,
    kd: line.kd,
    adr: line.adr,
    hs: line.hs,
    hsPct: line.hsPct,
    rounds: line.rounds,
    k3: line.k3,
    k4: line.k4,
    k5: line.k5,
  };
}

/**
 * Keeps a demo's events for the member. `checkFaceit`, when FACEIT is set up on this server, looks
 * for the member's new FACEIT matches now, so a demo sent right after the match finds it.
 */
export async function recordDemo(
  db: Db,
  accountId: string,
  deviceId: string | null,
  input: DemoInput,
  checkFaceit?: () => Promise<unknown>,
  now = new Date(),
): Promise<DemoOutcome> {
  const doc = input.doc as DemoDoc;
  const account = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { steamId: true } }),
  );
  const player = account.steamId ? findPlayer(doc, account.steamId) : -1;
  if (player < 0) return { status: 422, body: { skipped: "you did not play in this match" } };
  if (!doc.rounds.length) return { status: 422, body: { skipped: "no rounds were played" } };
  const line = demoLine(doc, player);
  const result = demoResult(doc, player);
  const key = { accountId, source: input.source, sourceId: input.sourceId };
  const find = () =>
    asAccount(db, accountId, (tx) =>
      tx.cs2Match.findUnique({ where: { accountId_source_sourceId: key }, select: { id: true } }),
    );

  let match = await find();
  if (!match && input.source === "faceit" && checkFaceit) {
    await checkFaceit().catch(() => undefined);
    match = await find();
    if (!match)
      return { status: 202, body: { later: "FACEIT has not listed this match for you yet" } };
  }
  if (!match) {
    // A Valve demo has no date inside: the file's time, never later than now.
    const fileTime = new Date(input.fileTime);
    const playedAt = fileTime.getTime() > now.getTime() ? now : fileTime;
    match = await asAccount(db, accountId, (tx) =>
      tx.cs2Match.upsert({
        where: { accountId_source_sourceId: key },
        create: {
          ...key,
          playedAt,
          map: result.map,
          mode: input.source === "faceit" ? "faceit" : null,
          result: result.result,
          score: result.score,
          stats: lineStats(line),
          meta: { from: "demo" },
        },
        update: {},
        select: { id: true },
      }),
    );
  }

  const matchId = match.id;
  const data = {
    format: doc.format,
    map: doc.map,
    rounds: doc.rounds.length,
    player,
    line: line as unknown as object,
    doc: doc as unknown as object,
    fileName: input.fileName,
    deviceId,
  };
  const created = await asAccount(db, accountId, async (tx) => {
    const had = await tx.cs2Demo.findUnique({ where: { matchId }, select: { matchId: true } });
    await tx.cs2Demo.upsert({
      where: { matchId },
      create: { matchId, accountId, ...data },
      update: data,
    });
    return !had;
  });
  return {
    status: created ? 201 : 200,
    body: {
      created,
      matchId,
      map: doc.map,
      result: result.result ? `${result.result} ${result.score}` : null,
      line,
    },
  };
}

// ---------- FACEIT's own route ----------

/** How far back the agent is asked for FACEIT demos it has not sent (FACEIT keeps them a few weeks). */
const WANTED_DAYS = 14;
/** At most this many links per ask: each is a download of a few hundred MB. */
const WANTED_MAX = 3;

export interface WantedDemo {
  source: "faceit";
  sourceId: string;
  /** A signed link, good for a short while. */
  url: string;
}

/**
 * The member's recent FACEIT matches with no demo yet, each with a signed download link. Only with
 * FACEIT's Downloads API token; without it the agent reads the demos the member downloads.
 */
export async function wantedDemos(
  db: Db,
  accountId: string,
  keys: { faceitKey?: string; downloadsToken?: string; fetch?: Fetch },
  now = new Date(),
): Promise<WantedDemo[]> {
  if (!keys.faceitKey || !keys.downloadsToken) return [];
  const matches = await asAccount(db, accountId, (tx) =>
    tx.cs2Match.findMany({
      where: {
        accountId,
        source: "faceit",
        demo: null,
        playedAt: { gte: new Date(now.getTime() - WANTED_DAYS * 86_400_000) },
      },
      orderBy: { playedAt: "desc" },
      take: WANTED_MAX,
      select: { sourceId: true },
    }),
  );
  const out: WantedDemo[] = [];
  for (const m of matches) {
    try {
      const [resource] = await faceitDemoUrls(keys.faceitKey, m.sourceId, keys.fetch);
      if (!resource) continue;
      const url = await faceitDemoLink(keys.downloadsToken, resource, keys.fetch);
      if (url) out.push({ source: "faceit", sourceId: m.sourceId, url });
    } catch {
      // This match waits for the next ask.
    }
  }
  return out;
}
