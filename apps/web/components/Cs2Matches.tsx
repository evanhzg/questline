// The newest CS2 matches (6.1): one row each, the figures that matter at a glance.
import type { Cs2MatchView } from "@/lib/cs2/ingest";

export const mapName = (m: string | null, source?: string) =>
  m
    ? m.replace(/^(de|cs|ar)_/, "").replace(/^\w/, (c) => c.toUpperCase())
    : source === "valve"
      ? "Premier or Competitive"
      : "Map unknown";

const when = (iso: string, exact: boolean) => {
  const d = new Date(iso);
  const s = d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return exact ? s : `found ${s}`;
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
            <b>{mapName(m.map, m.source)}</b>
            {m.score && <span className="mono">{m.score}</span>}
          </>
        );
        return (
          <li key={m.id}>
            <span className="when">
              {when(m.playedAt, m.timeExact)} · {m.source === "faceit" ? "FACEIT" : "Steam"}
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
                </small>
              ) : (
                <small>Figures come with its demo.</small>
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
