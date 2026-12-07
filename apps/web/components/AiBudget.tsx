"use client";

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
}

const MODE = { normal: "Normal", lean: "Lean", paused: "Claude paused" } as const;
/** The runner's queue changes without a signal to the web app, so look again now and then. */
const POLL_MS = 60_000;

const pct = (n: number | null) => (n === null ? "?" : `${Math.round(n)}%`);
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })
    : "unknown";
function age(iso: string | null) {
  if (!iso) return "never";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** The "AI budget": the governor's mode, both Pro windows and what the runner has queued. */
export function AiBudget({ socketToken }: { socketToken: string }) {
  const [b, setB] = useState<Budget | null>(null);

  const load = useCallback(
    () =>
      fetch("/api/ai/budget", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((v: Budget | null) => v && setB(v))
        .catch(() => {}),
    [],
  );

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

  if (!b) return null;
  const waiting = b.awaitingApproval > 0;
  const jobs = b.running + b.queued;
  const title = [
    `AI budget: ${MODE[b.mode]} (${b.reason})`,
    `Week ${pct(b.weekPct)} used, ${pct(b.passedPct)} of it passed; resets ${when(b.weekResetsAt)}`,
    `5-hour window ${pct(b.fiveHourPct)}${b.fiveHourResetsAt ? `; resets ${when(b.fiveHourResetsAt)}` : ""}`,
    `Last reading ${age(b.readAt)}${b.stale ? ": heavier jobs wait for a fresh one" : ""}`,
    `${b.running} running, ${b.queued} queued, ${b.awaitingApproval} waiting for your OK`,
  ].join("\n");

  return (
    <span className={`budget ${b.mode}${b.stale ? " stale" : ""}`} title={title} aria-label={title}>
      <span className="dot" aria-hidden />
      <span className="mode">{MODE[b.mode]}</span>
      <span className="nums">
        week {pct(b.weekPct)} · 5 h {pct(b.fiveHourPct)}
      </span>
      {waiting ? (
        <span className="ask">{b.awaitingApproval} waiting for you</span>
      ) : jobs > 0 ? (
        <span className="jobs">{jobs} queued</span>
      ) : null}
    </span>
  );
}
