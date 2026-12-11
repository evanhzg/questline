"use client";

import Link from "next/link";
import { useState } from "react";
import { LEVELS } from "@questline/planner/levels";
import type { LedgerSummary, LedgerWindow, OverrideKind } from "@/lib/ledger";
import { useFormat } from "./Prefs";

const WINDOWS: readonly LedgerWindow[] = [7, 30, 90];

const OVERRIDE_LABEL: Record<OverrideKind, { label: string; tone: string }> = {
  rejected: { label: "Rejected", tone: "warn" },
  undone: { label: "Undone", tone: "warn" },
  edited: { label: "Edited", tone: "next" },
  partial: { label: "Partial", tone: "next" },
};

const pctText = (rate: number | null) => (rate === null ? "–" : `${Math.round(rate * 100)}%`);

const weekPctText = (v: number | null) =>
  v === null ? "–" : v === 0 ? "0%" : `${Math.round(v * 100) / 100}%`;

const usdText = (v: number | null) =>
  v === null ? "–" : v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`;

const tokensText = (n: number | null) => {
  if (n === null) return "–";
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};

const minText = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${m}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
};

function Meter({ pct, warn = false }: { pct: number | null; warn?: boolean }) {
  return (
    <span className={`meter${warn ? " amber" : ""}`} aria-hidden="true">
      <b style={{ width: `${pct === null ? 0 : Math.min(100, Math.round(pct * 100))}%` }} />
    </span>
  );
}

/**
 * Ledger dashboard (7.4): acceptance per job and area, usage per accepted change,
 * estimate accuracy, and the proposals you overrode with your reasons.
 */
export function LedgerDashboard({ initial }: { initial: LedgerSummary }) {
  const { stamp } = useFormat();
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasonsOnly, setReasonsOnly] = useState(false);

  const pickWindow = async (days: LedgerWindow) => {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/ai/ledger?days=${days}`, { cache: "no-store" }).catch(() => null);
    setLoading(false);
    if (!res?.ok) {
      setError("Could not load that window.");
      return;
    }
    const next = (await res.json()) as LedgerSummary;
    setData(next);
    const q = new URLSearchParams(location.search);
    if (days === 30) q.delete("days");
    else q.set("days", String(days));
    const s = q.toString();
    history.replaceState(null, "", s ? `?${s}` : location.pathname);
  };

  const { totals } = data;
  const shownOverrides = reasonsOnly
    ? data.overrides.filter((o) => Boolean(o.userReason))
    : data.overrides;

  return (
    <>
      <div className="ledger-toolbar">
        <div className="tabs" role="group" aria-label="Time window">
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              disabled={loading}
              aria-pressed={data.days === w}
              onClick={() => void pickWindow(w)}
            >
              Last {w} days
            </button>
          ))}
        </div>
        <Link className="btn ghost" href="/settings#autonomy">
          Autonomy settings
        </Link>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <dl className="stats">
        <div className="stat">
          <dt>Acceptance</dt>
          <dd className={totals.rate !== null && totals.rate >= 0.8 ? "green" : undefined}>
            {pctText(totals.rate)}
          </dd>
        </div>
        <div className="stat">
          <dt>Accepted / rejected</dt>
          <dd>
            {totals.accepted} / {totals.rejected}
          </dd>
        </div>
        <div className="stat">
          <dt>Week % / accepted</dt>
          <dd className="amber">{weekPctText(totals.weekPctPerAccepted)}</dd>
        </div>
        <div className="stat">
          <dt>Estimate accuracy</dt>
          <dd
            className={
              totals.accuracyPct !== null && totals.accuracyPct >= 70 ? "green" : undefined
            }
          >
            {totals.accuracyPct === null ? "–" : `${totals.accuracyPct}%`}
          </dd>
        </div>
      </dl>

      <section>
        <div className="section-head">
          <h2>
            Acceptance &amp; usage <em>per job</em>
          </h2>
          <span className="hint">{totals.runs} AI runs</span>
        </div>
        {data.byJob.length === 0 ? (
          <p className="empty">No AI runs or decided proposals in the last {data.days} days.</p>
        ) : (
          <div className="ledger-table-wrap">
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Runs</th>
                  <th>Acceptance</th>
                  <th>Week %</th>
                  <th>% / accepted</th>
                  <th>Cost / accepted</th>
                  <th>Tokens / accepted</th>
                </tr>
              </thead>
              <tbody>
                {data.byJob.map((j) => (
                  <tr key={j.job}>
                    <td>
                      <b>{j.label}</b>
                      <small className="mono">{j.job}</small>
                    </td>
                    <td className="mono">
                      {j.runs}
                      {j.failedRuns > 0 && <small>{j.failedRuns} failed</small>}
                    </td>
                    <td>
                      <div className="ledger-rate">
                        <Meter pct={j.rate} warn={j.rate !== null && j.rate < 0.8} />
                        <span className="mono">
                          {pctText(j.rate)} ({j.accepted}/{j.accepted + j.rejected})
                        </span>
                      </div>
                    </td>
                    <td className="mono">{weekPctText(j.weekPct)}</td>
                    <td className="mono">{weekPctText(j.weekPctPerAccepted)}</td>
                    <td className="mono">{usdText(j.costUsdPerAccepted)}</td>
                    <td className="mono">{tokensText(j.tokensPerAccepted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>
            Acceptance <em>per area</em>
          </h2>
          <Link href="/settings#autonomy">Change levels →</Link>
        </div>
        {data.byArea.length === 0 ? (
          <p className="empty">No decided proposals per area in the last {data.days} days.</p>
        ) : (
          <ul className="rows ledger-areas">
            {data.byArea.map((a) => (
              <li key={a.area}>
                <span className="what">
                  <b>{a.label}</b>
                  <small>
                    L{a.level} {LEVELS[a.level]?.name} · {a.accepted} kept, {a.rejected} turned down
                  </small>
                </span>
                <div className="ledger-rate">
                  <Meter pct={a.rate} warn={a.rate !== null && a.rate < 0.8} />
                  <span className="mono">{pctText(a.rate)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>
            Estimate <em>accuracy</em>
          </h2>
          <span className="hint">Within ±25% of estimate</span>
        </div>
        {data.accuracy.length === 0 && data.paces.length === 0 ? (
          <p className="empty">
            No completed tasks with check-ins and estimates in the last {data.days} days.
          </p>
        ) : (
          <>
            {data.accuracy.length > 0 && (
              <ul className="rows ledger-areas">
                {data.accuracy.map((a) => (
                  <li key={a.area}>
                    <span className="what">
                      <b>{a.label}</b>
                      <small>
                        {a.tasks} {a.tasks === 1 ? "task" : "tasks"} · {minText(a.actualMin)} actual
                        vs {minText(a.estimatedMin)} estimated ({a.paceRatio}× pace)
                      </small>
                    </span>
                    <div className="ledger-rate">
                      <Meter pct={a.accuracyPct / 100} warn={a.accuracyPct < 70} />
                      <span className="mono">{a.accuracyPct}%</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {data.paces.length > 0 && (
              <div className="ledger-paces">
                <h3>Measured pace snapshots</h3>
                <ul className="rows">
                  {data.paces.map((p) => (
                    <li key={p.key}>
                      <span className="what">
                        <b>{p.label}</b>
                        <small>
                          Updated{" "}
                          <time dateTime={p.at} suppressHydrationWarning>
                            {stamp(p.at)}
                          </time>
                        </small>
                      </span>
                      <span className="tag">{Math.round(p.ratio * 100)}% of estimate</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>
            Proposals you <em>overrode</em>
          </h2>
          <button
            type="button"
            className="quiet"
            aria-pressed={reasonsOnly}
            onClick={() => setReasonsOnly((v) => !v)}
          >
            {reasonsOnly ? "Showing with reason" : "With reason only"}
          </button>
        </div>
        {shownOverrides.length === 0 ? (
          <p className="empty">
            {reasonsOnly
              ? "No overrides with a written reason in this window."
              : `No overridden proposals in the last ${data.days} days.`}
          </p>
        ) : (
          <ul className="rows ledger-overrides">
            {shownOverrides.map((o) => {
              const badge = OVERRIDE_LABEL[o.kind];
              return (
                <li key={o.id}>
                  <span className="when">
                    <time dateTime={o.at} suppressHydrationWarning>
                      {stamp(o.at)}
                    </time>
                  </span>
                  <span className="what">
                    <b>{o.proposalReason}</b>
                    <small>
                      {o.areaLabel} · {o.jobLabel} · {o.summary}
                    </small>
                    {o.userReason && (
                      <small className="ledger-reason">Reason: {o.userReason}</small>
                    )}
                  </span>
                  <span className={`tag ${badge.tone}`}>{badge.label}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
