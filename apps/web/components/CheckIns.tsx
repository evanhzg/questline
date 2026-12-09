"use client";

import { useCallback, useEffect, useState } from "react";
import type { PendingCheckIn } from "@questline/planner/checkin";
import { wallClock, hhmm } from "@questline/planner/time";
import { openSocket } from "@/lib/socket";

const clock = (iso: string, tz: string) => {
  const w = wallClock(new Date(iso), tz);
  return hhmm(w.hour * 60 + w.minute);
};

/** One check-in. `early`: the block is not over, so it starts on Partly with the minutes so far. */
export function CheckInCard({
  c,
  tz,
  done,
  early = false,
}: {
  c: PendingCheckIn;
  tz: string;
  done: () => void;
  early?: boolean;
}) {
  const [partly, setPartly] = useState(early && c.lengthMin > 5);
  const [minutes, setMinutes] = useState(Math.min(c.suggestedMin, c.lengthMin - 5));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const answer = async (outcome: "done" | "partly" | "skipped") => {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/planner/blocks/${c.blockId}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outcome,
        minutes: outcome === "partly" ? minutes : undefined,
        note: note || undefined,
      }),
    });
    setBusy(false);
    if (res.ok) return done();
    setError(
      ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not save.",
    );
  };

  return (
    <div className="setting">
      <span>
        <b>
          How did {c.task} go?{" "}
          <small className="mono">
            {clock(c.startsAt, tz)} – {clock(c.endsAt, tz)}
          </small>
        </b>
        <small>{c.question ?? c.goal ?? "Tell Questline how it went."}</small>
        {c.fromSession && <small>A recorded session covers {c.suggestedMin} minutes of it.</small>}
        {error && <small className="error">{error}</small>}
      </span>
      <span className="row">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          aria-label="Note"
          maxLength={300}
        />
        {partly && (
          <>
            <input
              type="number"
              min={5}
              max={c.lengthMin - 5}
              step={5}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              aria-label="Minutes done"
              style={{ width: "5em" }}
            />
            <button className="btn" disabled={busy} onClick={() => answer("partly")}>
              Save {minutes} min
            </button>
          </>
        )}
        {!partly && (
          <>
            <button className="btn" disabled={busy} onClick={() => answer("done")}>
              Done
            </button>
            {c.lengthMin > 5 && (
              <button className="btn ghost" disabled={busy} onClick={() => setPartly(true)}>
                Partly
              </button>
            )}
          </>
        )}
        <button className="btn ghost" disabled={busy} onClick={() => answer("skipped")}>
          Skipped
        </button>
      </span>
    </div>
  );
}

/** Blocks that ended and wait for an answer (3.6). Answering plans the rest again from now. */
export function CheckIns({ socketToken, tz }: { socketToken: string; tz: string }) {
  const [items, setItems] = useState<PendingCheckIn[]>([]);
  const load = useCallback(async () => {
    const res = await fetch("/api/planner/checkins", { cache: "no-store" });
    if (res.ok) setItems(((await res.json()) as { checkins: PendingCheckIn[] }).checkins);
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 60_000);
    const { socket, release } = openSocket(socketToken);
    socket.on("plan.changed", load);
    return () => {
      clearInterval(timer);
      socket.off("plan.changed", load);
      release();
    };
  }, [socketToken, load]);

  if (!items.length) return null;
  return (
    <section aria-label="Check-ins">
      <div className="section-head">
        <h2>
          <em>Check in</em>
        </h2>
      </div>
      {items.map((c) => (
        <CheckInCard key={c.blockId} c={c} tz={tz} done={() => void load()} />
      ))}
    </section>
  );
}
