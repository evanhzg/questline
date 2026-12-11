// The newest CS2 matches (6.1): one row each, the figures that matter at a glance. A match whose demo
// the desktop agent read (6.2) adds KAST and opening duels, and a demo tag.
import type { Cs2MatchView } from "@/lib/cs2/ingest";

export const mapName = (m: string | null) =>
  m ? m.replace(/^(de|cs|ar)_/, "").replace(/^\w/, (c) => c.toUpperCase()) : "Map unknown";

const when = (iso: string) => {
  const d = new Date(iso);
  const s = d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return s;
};

const fmt = (v: number | undefined, digits = 0) => (v === undefined ? "–" : v.toFixed(digits));

export function Cs2Matches({ matches }: { matches: Cs2MatchView[] }) {
  if (!matches.length)
    return (
      <p className="empty">
        No match read yet. Your next one shows here a few minutes after it ends.
      </p>
    );
  return (
    <ul className="rows cs2-matches">
      {matches.map((m) => {
        const s = m.stats ?? {};
        const head = (
          <>
            <b>{mapName(m.map)}</b>
            {m.score && <span className="mono">{m.score}</span>}
            {m.demo && (
              <span className="cs2-demo" title={`Read from the demo: ${m.demo.rounds} rounds`}>
                demo
              </span>
            )}
          </>
        );
        return (
          <li key={m.id}>
            <span className="when">
              {when(m.playedAt)} · {m.source === "faceit" ? "FACEIT" : "Matchmaking"}
            </span>
            <span className="what">
              {m.url ? (
                <a href={m.url} rel="noreferrer" target="_blank">
                  {head}
                </a>
              ) : (
                head
              )}
              {m.stats ? (
                <small className="mono">
                  {fmt(s.kills)}-{fmt(s.deaths)}-{fmt(s.assists)} · ADR {fmt(s.adr)} · HS{" "}
                  {fmt(s.hsPct)}%{s.eloAfter !== undefined && ` · Elo ${s.eloAfter}`}
                  {m.demo &&
                    ` · KAST ${m.demo.kast}% · Opening ${m.demo.openingKills}/${m.demo.openingDeaths}`}
                </small>
              ) : (
                <small>No figures for this match.</small>
              )}
            </span>
            <span
              className={`tag ${m.result === "win" ? "on" : m.result === "loss" ? "warn" : ""}`}
            >
              {m.result ?? "played"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
