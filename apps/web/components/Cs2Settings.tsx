"use client";

// Settings > Linked accounts, CS2 (6.1): FACEIT found from your Steam ID, checked hourly, and a check now.
import { useState } from "react";
import type { Cs2View } from "@/lib/cs2/ingest";

async function call(url: string, method: string, body?: object) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  }).catch(() => null);
  const out = (await res?.json().catch(() => ({}))) as Cs2View & { error?: string; added?: number };
  return res?.ok
    ? { ok: true as const, out }
    : { ok: false as const, error: out?.error ?? "Failed." };
}

export function Cs2Settings({ initial }: { initial: Cs2View }) {
  const [v, setV] = useState(initial);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (
    url: string,
    method: string,
    body: object | undefined,
    done: (o: Cs2View & { added?: number }) => string,
  ) => {
    setBusy(true);
    const r = await call(url, method, body);
    setBusy(false);
    if (!r.ok) return setNote(r.error);
    setV(r.out);
    setNote(done(r.out));
  };
  const off = !v.sources.faceit;

  return (
    <>
      <div className="setting">
        <span>
          <b>FACEIT</b>
          <small>
            {off
              ? "Match reading is not set up on this server yet."
              : v.faceit
                ? `${v.faceit.nickname} · level ${v.faceit.level ?? "?"} · ${v.faceit.elo ?? "?"} Elo`
                : v.checkedAt
                  ? "No FACEIT CS2 account found for your Steam ID."
                  : "Found from your Steam ID at the next check."}
          </small>
        </span>
        <button
          className="btn ghost"
          disabled={busy || off}
          onClick={() =>
            void run("/api/cs2/check", "POST", undefined, (o) =>
              o.added ? `${o.added} new match${o.added > 1 ? "es" : ""}.` : "Nothing new.",
            )
          }
        >
          Check now
        </button>
      </div>
      {(note || v.error) && (
        <p className="note" role="status">
          {note || v.error}
        </p>
      )}
    </>
  );
}
