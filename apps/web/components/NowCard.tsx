"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { NowBlock, NowState } from "@questline/planner/now";
import { hhmm, wallClock } from "@questline/planner/time";
import { openSocket } from "@/lib/socket";
import { CheckInCard } from "./CheckIns";

const clock = (iso: string, tz: string) => {
  const w = wallClock(new Date(iso), tz);
  return hhmm(w.hour * 60 + w.minute);
};

/** "42 min", "1 h 05", or "under a minute". */
function left(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/**
 * The Now card (3.7): the block you are in with its goal and time left, then what is next. Start,
 * +15 min and Finish (the check-in) work right here. It refreshes on plan changes and when a block
 * ends, so it is right on any device left open.
 */
export function NowCard({
  initial,
  tz,
  socketToken,
  big = false,
}: {
  initial: NowState;
  tz: string;
  socketToken: string;
  big?: boolean;
}) {
  const [state, setState] = useState(initial);
  const [now, setNow] = useState(() => new Date(initial.at).getTime());
  const [finishing, setFinishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/planner/now", { cache: "no-store" });
    if (res.ok) setState((await res.json()) as NowState);
  }, []);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const poll = setInterval(load, 60_000);
    const { socket, release } = openSocket(socketToken);
    socket.on("plan.changed", load);
    const visible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", visible);
    setNow(Date.now());
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      socket.off("plan.changed", load);
      release();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [socketToken, load]);

  // A block that ends (or one that begins) while the page is open is picked up without a reload.
  const { current, next } = state;
  useEffect(() => {
    const edge = [current?.endsAt, next?.startsAt]
      .filter((x): x is string => !!x)
      .map((x) => new Date(x).getTime() - Date.now())
      .filter((ms) => ms > 0 && ms < 6 * 3_600_000);
    if (!edge.length) return;
    const t = setTimeout(load, Math.min(...edge) + 1_000);
    return () => clearTimeout(t);
  }, [current?.endsAt, next?.startsAt, load]);

  const act = async (url: string, body?: unknown) => {
    setBusy(true);
    setError("");
    const res = await fetch(url, {
      method: "POST",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    setBusy(false);
    if (!res.ok)
      setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Failed.");
    await load();
  };

  const block = (b: NowBlock) => (
    <>
      <h2>{b.task ?? b.kind}</h2>
      {b.task && b.goal && b.goal !== b.task && <p>{b.goal}</p>}
      {b.successCriterion && <p className="mono">Done when: {b.successCriterion}</p>}
    </>
  );

  return (
    <section className={`now${big ? " big" : ""}`} aria-label="Now">
      <p className="top">
        <span>Now</span>
        {state.waiting > 0 && <Link href="/planner">{state.waiting} to check in</Link>}
      </p>
      {current ? (
        <>
          {block(current)}
          <p className="mono">
            {clock(current.startsAt, tz)} – {clock(current.endsAt, tz)}
            {" · "}
            {new Date(current.startsAt).getTime() > now
              ? `starts in ${left(new Date(current.startsAt).getTime() - now)}`
              : `${left(new Date(current.endsAt).getTime() - now)} left`}
            {current.status === "ACTIVE" && " · under way"}
          </p>
          {current.task && !finishing && (
            <p className="row">
              {current.status === "PLANNED" && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => act(`/api/planner/blocks/${current.blockId}/start`)}
                >
                  Start
                </button>
              )}
              <button
                className="btn ghost"
                disabled={busy}
                onClick={() =>
                  act(`/api/planner/blocks/${current.blockId}/extend`, { minutes: 15 })
                }
              >
                +15 min
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => setFinishing(true)}>
                Finish
              </button>
            </p>
          )}
          {finishing && current.task && (
            <CheckInCard
              early
              tz={tz}
              done={() => {
                setFinishing(false);
                void load();
              }}
              c={{
                blockId: current.blockId,
                task: current.task,
                kind: current.kind,
                goal: current.goal,
                question: current.checkIn,
                startsAt: current.startsAt,
                endsAt: current.endsAt,
                lengthMin: current.lengthMin,
                suggestedMin: Math.max(
                  5,
                  Math.min(
                    current.lengthMin,
                    Math.round((now - new Date(current.startsAt).getTime()) / 300_000) * 5,
                  ),
                ),
                fromSession: false,
              }}
            />
          )}
        </>
      ) : (
        <p>Nothing is planned right now.</p>
      )}
      {error && <p className="error">{error}</p>}
      {next && (
        <p className="next">
          <span className="mono">Next, {clock(next.startsAt, tz)}</span> {next.task}
          {next.goal && next.goal !== next.task ? `: ${next.goal}` : ""}
        </p>
      )}
      {!current && !next && (
        <p>
          <Link href="/planner">Plan the week</Link> to fill it.
        </p>
      )}
    </section>
  );
}
