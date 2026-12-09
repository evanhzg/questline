"use client";

// Screen readings waiting on a game's page: what was read on a game screen, field by field. The
// desktop agent reads MW4 screens for /camos; the browser reads GTA 6 screenshots for /gta6.
// Sure fields that would change something come ticked; unsure ones, and anything lower than what the
// player has now, wait for a tick. Nothing changes until the player applies.
import { useCallback, useEffect, useState } from "react";
import type { Mode, ReadField as Mw4Field } from "@questline/mw4";
import type { Counts } from "@/lib/camos";
import type { Game, PendingReading, ReadField } from "@/lib/readings";
import { openSocket } from "@/lib/socket";
import { useFormat } from "./Prefs";

const MODE_LABEL: Record<Mode, string> = { mp: "Multiplayer", dmz: "DMZ", wz: "Warzone" };
const SOURCE_LABEL: Record<string, string> = {
  hotkey: "hotkey",
  steam: "Steam screenshot",
  upload: "screenshot",
};

/** What a field would change, in words; whether it changes anything; whether it goes down. */
export type Described = { text: string; changes: boolean; lower: boolean };
export type Describe = (f: ReadField) => Described;

/** For /camos: a camo's counter in one mode, or the camo done. */
export const describeCamo =
  (done: Set<string>, counts: Counts): Describe =>
  (field) => {
    const f = field as Mw4Field;
    const isDone = done.has(f.ref);
    if (f.mode && f.count !== undefined) {
      const have = counts[f.ref]?.[f.mode] ?? 0;
      const read = `${MODE_LABEL[f.mode]} ${f.count}/${f.target}`;
      if (isDone) return { text: `${read}, already done`, changes: false, lower: false };
      if (f.count === have) return { text: `${read}, as now`, changes: false, lower: false };
      return { text: `${read}, now ${have}`, changes: true, lower: f.count < have };
    }
    return isDone
      ? { text: "done, already done", changes: false, lower: false }
      : { text: "done", changes: true, lower: false };
  };

const defaultPicks = (r: PendingReading, describe: Describe) =>
  new Set(
    r.fields.flatMap((f, i) => {
      const d = describe(f);
      return f.sure && d.changes && !d.lower ? [i] : [];
    }),
  );

export function Readings({
  game,
  initial,
  socketToken,
  describe,
  intro,
}: {
  game: Game;
  initial: PendingReading[];
  socketToken: string;
  describe: Describe;
  /** Where the readings come from, in a sentence. */
  intro: string;
}) {
  const { minutes } = useFormat();
  const [readings, setReadings] = useState(initial);
  // Ticks the player changed, by reading; the others follow the defaults.
  const [picked, setPicked] = useState<Record<string, Set<number>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/readings?game=${game}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setReadings((await res.json()) as PendingReading[]);
    } catch {
      setError("Could not refresh the screen readings. Check your connection.");
    }
  }, [game]);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("reading.changed", onChange);
    return () => {
      socket.off("reading.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  if (!readings.length) return null;

  const picksOf = (r: PendingReading) => picked[r.id] ?? defaultPicks(r, describe);
  const toggle = (r: PendingReading, i: number) =>
    setPicked((all) => {
      const next = new Set(picksOf(r));
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return { ...all, [r.id]: next };
    });

  const decide = async (r: PendingReading, body: object) => {
    setBusy(r.id);
    setError(null);
    try {
      const res = await fetch(`/api/readings/${encodeURIComponent(r.id)}?game=${game}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      // 404: another screen decided first; the list below is current either way.
      if (!res.ok && res.status !== 404) throw new Error(String(res.status));
      if (res.ok) setReadings((await res.json()) as PendingReading[]);
      else await reload();
    } catch {
      setError("That was not saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="readings" aria-label="Screen readings to check">
      <h2>
        From your <em>screen</em>
      </h2>
      <p className="help">
        {intro} Tick what matches the game, then apply; unsure fields are left unticked.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {readings.map((r) => {
        const picks = picksOf(r);
        const d = new Date(r.capturedAt);
        const at = minutes(d.getHours() * 60 + d.getMinutes());
        return (
          <article key={r.id} className="reading">
            <header>
              <b>{r.subject}</b>
              <small>
                {SOURCE_LABEL[r.source] ?? r.source}, {at}
              </small>
            </header>
            {r.fields.length > 0 && (
              <ul>
                {r.fields.map((f, i) => {
                  const d = describe(f);
                  return (
                    <li key={i}>
                      <label>
                        <input
                          type="checkbox"
                          checked={picks.has(i)}
                          onChange={() => toggle(r, i)}
                          disabled={busy === r.id}
                        />
                        <span>
                          {f.title.replace(`${r.subject}: `, "")}: {d.text}
                          {!f.sure && <em className="check">check</em>}
                          {d.lower && <em className="check">lower than now</em>}
                        </span>
                      </label>
                      <small className="seen">Read: “{f.seen}”</small>
                    </li>
                  );
                })}
              </ul>
            )}
            {r.notes.map((n) => (
              <p key={n} className="hint">
                {n}
              </p>
            ))}
            <div className="actions">
              <button
                type="button"
                className="btn"
                disabled={busy === r.id || picks.size === 0}
                onClick={() => decide(r, { action: "apply", fields: [...picks] })}
              >
                Apply {picks.size} ticked
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={busy === r.id}
                onClick={() => decide(r, { action: "dismiss" })}
              >
                Dismiss
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
