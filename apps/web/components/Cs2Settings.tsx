"use client";

// Settings > Linked accounts, CS2 (6.1): FACEIT found from your Steam ID, your Steam match codes,
// and a check now.
import { useState } from "react";
import type { Cs2View } from "@/lib/cs2/ingest";

const HELP = "https://help.steampowered.com/en/wizard/HelpWithGameIssue/?appid=730&issueid=128";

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
  const [auth, setAuth] = useState("");
  const [code, setCode] = useState("");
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
  const off = !v.sources.faceit && !v.sources.steam;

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
      <div className="setting cs2-steam">
        <span>
          <b>Steam matches</b>
          <small>
            {v.steam.linked ? (
              <>
                {v.sources.steam ? "Premier and Competitive found on their own" : "Codes saved"} ·
                last {v.steam.shareCode?.slice(0, 16)}…
              </>
            ) : (
              <>
                Premier and Competitive: paste your codes from{" "}
                <a href={HELP} rel="noreferrer" target="_blank">
                  Steam&apos;s match history page
                </a>
                .
              </>
            )}
          </small>
        </span>
        {v.steam.linked ? (
          <button
            className="btn ghost"
            disabled={busy}
            onClick={() =>
              void run("/api/cs2/steam", "DELETE", undefined, () => "Steam codes removed.")
            }
          >
            Forget
          </button>
        ) : (
          <span className="row">
            <input
              type="text"
              aria-label="Authentication code"
              placeholder="AAAA-AAAAA-AAAA"
              maxLength={20}
              value={auth}
              onChange={(e) => setAuth(e.target.value)}
              autoComplete="off"
            />
            <input
              type="text"
              aria-label="Latest match share code"
              placeholder="CSGO-xxxxx-…"
              maxLength={40}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
            />
            <button
              className="btn"
              disabled={busy || !auth.trim() || !code.trim()}
              onClick={() =>
                void run("/api/cs2/steam", "PUT", { authCode: auth, shareCode: code }, () => {
                  setAuth("");
                  setCode("");
                  return v.sources.steam
                    ? "Saved: new matches show within minutes."
                    : "Saved: read once the server is set up.";
                })
              }
            >
              Save
            </button>
          </span>
        )}
      </div>
      {(note || v.error) && (
        <p className="note" role="status">
          {note || v.error}
        </p>
      )}
    </>
  );
}
