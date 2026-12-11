"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { openSocket } from "@/lib/socket";

interface Budget {
  mode: "normal" | "lean" | "paused";
  reason: string;
  weekPct: number | null;
  fiveHourPct: number | null;
  passedPct: number | null;
  weekResetsAt: string | null;
  fiveHourResetsAt: string | null;
  readAt: string | null;
  stale: boolean;
  queued: number;
  awaitingApproval: number;
  running: number;
  recent: { id: string; job: string; outcome: string; at: string }[];
}

const MODE = { normal: "Normal", lean: "Lean", paused: "Claude paused" } as const;
const OUTCOME: Record<string, [label: string, tone: string]> = {
  QUEUED: ["Queued", ""],
  AWAITING_APPROVAL: ["Wait", "next"],
  RUNNING: ["Running", "next"],
  OK: ["OK", "on"],
  FAILED: ["Failed", "warn"],
  WAITING_FOR_USER: ["Wait", "next"],
  SKIPPED_BY_GOVERNOR: ["Skipped", ""],
  CANCELLED: ["Cancelled", ""],
};
/** The runner's queue changes without a signal to the web app, so look again now and then. */
const POLL_MS = 60_000;

const pct = (n: number | null) => (n === null ? "?" : `${Math.round(n)}%`);
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })
    : "unknown";
function age(iso: string | null) {
  if (!iso) return "never";
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  return min < 60 * 48 ? `${Math.round(min / 60)}h ago` : `${Math.round(min / 1440)}d ago`;
}

/** The rail, the top bar and the live rail all show the budget: those asking at once share one request. */
let inFlight: Promise<Budget | null> | null = null;
const fetchBudget = () =>
  (inFlight ??= fetch("/api/ai/budget", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<Budget>) : null))
    .catch(() => null)
    .finally(() => (inFlight = null)));

function useBudget(socketToken: string) {
  const [b, setB] = useState<Budget | null>(null);

  const load = useCallback(() => fetchBudget().then((v) => v && setB(v)), []);

  useEffect(() => {
    void load();
    const timer = setInterval(load, POLL_MS);
    const { socket, release } = openSocket(socketToken);
    const onBudget = () => void load();
    socket.on("ai.budget", onBudget);
    return () => {
      clearInterval(timer);
      socket.off("ai.budget", onBudget);
      release();
    };
  }, [socketToken, load]);

  return b;
}

const describe = (b: Budget) =>
  [
    `AI budget: ${MODE[b.mode]} (${b.reason})`,
    `Week ${pct(b.weekPct)} used, ${pct(b.passedPct)} of it passed; resets ${when(b.weekResetsAt)}`,
    `5-hour window ${pct(b.fiveHourPct)}${b.fiveHourResetsAt ? `; resets ${when(b.fiveHourResetsAt)}` : ""}`,
    `Last reading ${age(b.readAt)}${b.stale ? ": heavier jobs wait for a fresh one" : ""}`,
    `${b.running} running, ${b.queued} queued, ${b.awaitingApproval} waiting for your OK`,
  ].join("\n");

/** One line of the budget, for the widths that have no live rail. */
export function BudgetChip({ socketToken }: { socketToken: string }) {
  const b = useBudget(socketToken);
  if (!b) return null;
  const title = describe(b);
  const waiting = b.awaitingApproval > 0;
  // Runs waiting for your OK are answered on /settings (4.3).
  if (waiting)
    return (
      <Link
        href="/settings#approvals"
        className="budget-chip ask"
        title={title}
        role="status"
        aria-label={title}
      >
        AI · {b.awaitingApproval} waiting
      </Link>
    );
  return (
    <span className={`budget-chip ${b.mode}`} title={title} role="status" aria-label={title}>
      AI · week {pct(b.weekPct)}
    </span>
  );
}

function Quota({ label, value, tone }: { label: string; value: number | null; tone?: string }) {
  return (
    <div className="quota">
      <p>
        <span>{label}</span>
        <span className="mono">{pct(value)}</span>
      </p>
      <div className={`meter ${tone ?? ""}`} aria-hidden="true">
        <b style={{ width: `${Math.min(100, value ?? 0)}%` }} />
      </div>
    </div>
  );
}

/** The live rail's AI runner: the governor's mode, both usage windows and the run ledger. */
export function AiRunner({ socketToken }: { socketToken: string }) {
  const b = useBudget(socketToken);
  return (
    <section>
      <div className="live-head">
        <h2>AI runner</h2>
        {b && (
          <span
            className={`tag ${b.mode === "normal" ? "on" : b.mode === "lean" ? "boxed" : "warn"}`}
            title={describe(b)}
          >
            {MODE[b.mode]}
          </span>
        )}
      </div>
      {b ? (
        <>
          <Quota label="5-hour window" value={b.fiveHourPct} />
          <Quota label="Week" value={b.weekPct} tone="amber" />
          {b.awaitingApproval > 0 ? (
            <p className="live-note warn">
              <Link href="/settings#approvals">{b.awaitingApproval} waiting for your OK</Link>
            </p>
          ) : (
            <p className="live-note">
              {b.readAt ? `Read ${age(b.readAt)}` : "No usage reading yet"}
              {b.running + b.queued > 0 && ` · ${b.running + b.queued} queued`}
            </p>
          )}
          <div className="live-head" style={{ marginTop: 14 }}>
            <h3>Recent ledger</h3>
            <Link href="/ledger" className="quiet">
              Full ledger
            </Link>
          </div>
          {b.recent.length === 0 ? (
            <p className="live-note">No AI runs yet.</p>
          ) : (
            <ul className="ledger">
              {b.recent.map((r) => {
                const [label, tone] = OUTCOME[r.outcome] ?? [r.outcome, ""];
                return (
                  <li key={r.id}>
                    <span>
                      {r.job.replaceAll("_", " ")}
                      <small>{age(r.at)}</small>
                    </span>
                    <span className={`tag ${tone}`}>{label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <p className="live-note">Loading the AI budget.</p>
      )}
    </section>
  );
}
