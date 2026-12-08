"use client";

// Screen readings waiting on /camos: what the desktop agent read on a game screen, field by field.
// Sure fields that would change something come ticked; unsure ones, and anything lower than what the
// player has now, wait for a tick. Nothing changes until the player applies.
import { useCallback, useEffect, useState } from "react";
import type { Mode, ReadField } from "@questline/mw4";
import type { Counts } from "@/lib/camos";
import type { PendingReading } from "@/lib/readings";
import { openSocket } from "@/lib/socket";

const MODE_LABEL: Record<Mode, string> = { mp: "Multiplayer", dmz: "DMZ", wz: "Warzone" };
const SOURCE_LABEL: Record<string, string> = { hotkey: "hotkey", steam: "Steam screenshot" };

type Now = { done: Set<string>; counts: Counts };

/** What a field would change, in words, and whether it changes anything at all. */
function describe(f: ReadField, now: Now): { text: string; changes: boolean; lower: boolean } {
  const isDone = now.done.has(f.ref);
  if (f.mode && f.count !== undefined) {
    const have = now.counts[f.ref]?.[f.mode] ?? 0;
    const read = `${MODE_LABEL[f.mode]} ${f.count}/${f.target}`;
    if (isDone) return { text: `${read}, already done`, changes: false, lower: false };
    if (f.count === have) return { text: `${read}, as now`, changes: false, lower: false };
    return { text: `${read}, now ${have}`, changes: true, lower: f.count < have };
  }
  return isDone
    ? { text: "done, already done", changes: false, lower: false }
    : { text: "done", changes: true, lower: false };
}

const defaultPicks = (r: PendingReading, now: Now) =>
  new Set(
    r.fields.flatMap((f, i) => {
      const d = describe(f, now);
      return f.sure && d.changes && !d.lower ? [i] : [];
    }),
  );

export function Readings({
  initial,
  socketToken,
  done,
  counts,
}: {
  initial: PendingReading[];
  socketToken: string;
  done: Set<string>;
  counts: Counts;
}) {
  const [readings, setReadings] = useState(initial);
  // Ticks the player changed, by reading; the others follow the defaults.
  const [picked, setPicked] = useState<Record<string, Set<number>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now: Now = { done, counts };

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/readings");
      if (!res.ok) throw new Error(String(res.status));
      setReadings((await res.json()) as PendingReading[]);
    } catch {
      setError("Could not refresh the screen readings. Check your connection.");
    }
  }, []);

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

  const picksOf = (r: PendingReading) => picked[r.id] ?? defaultPicks(r, now);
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
      const res = await fetch(`/api/readings/${encodeURIComponent(r.id)}`, {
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
        Read by the desktop agent. Tick what matches the game, then apply; unsure fields are left
        unticked.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {readings.map((r) => {
        const picks = picksOf(r);
        const at = new Date(r.capturedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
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
                  const d = describe(f, now);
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
