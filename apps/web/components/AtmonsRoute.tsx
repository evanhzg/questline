"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { RouteView } from "@/lib/atmons-route";
import { openSocket } from "@/lib/socket";

type Chapter = { id: string; title: string; group: string };

const span = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;

/** What to do next in the quest book, toward the goal you pick. The same route answers `/ql next`. */
export function AtmonsRoute({
  initial,
  chapters,
  socketToken,
  packKey = "atmons",
  baseHref = "/atmons",
}: {
  initial: RouteView;
  chapters: Chapter[];
  socketToken: string;
  packKey?: string;
  baseHref?: string;
}) {
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const [route, setRoute] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async (init?: RequestInit) => {
      try {
        const res = await fetch(`/api/atmons/pathfinder${qs}`, { cache: "no-store", ...init });
        if (!res.ok) throw new Error(String(res.status));
        setRoute((await res.json()) as RouteView);
        setError(null);
      } catch {
        setError("Could not update the route. Check your connection and try again.");
      }
    },
    [qs],
  );

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void call();
    socket.on("progress.changed", onChange);
    return () => {
      socket.off("progress.changed", onChange);
      release();
    };
  }, [socketToken, call]);

  const send = (init: RequestInit) => {
    setBusy(true);
    void call({ ...init, headers: { "content-type": "application/json" } }).finally(() =>
      setBusy(false),
    );
  };
  const mark = (quest: string, how: "done" | "skip") =>
    send({ method: "POST", body: JSON.stringify({ quest, how }) });
  const choose = (goal: string) => send({ method: "PUT", body: JSON.stringify({ goal }) });

  // A quest goal is kept by the game's own commands; the page offers the whole book and each chapter.
  const known = route.goal === "all" || chapters.some((c) => route.goal === `chapter:${c.id}`);
  const first = route.steps.find((s) => !s.blocked);

  return (
    <section aria-label="Your route">
      <div className="section-head">
        <h2>Your route</h2>
        <span className="mono">
          {route.remaining === 0
            ? "Nothing left"
            : `${route.remaining} quests, about ${span(route.minutes)}`}
        </span>
      </div>
      <div className="finder">
        <label>
          <span className="hint">Aim for </span>
          <select value={route.goal} disabled={busy} onChange={(e) => choose(e.target.value)}>
            <option value="all">The whole book</option>
            {!known && <option value={route.goal}>One quest</option>}
            {chapters.map((c) => (
              <option key={c.id} value={`chapter:${c.id}`}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {route.steps.length === 0 ? (
        <p className="empty">
          {route.goal === "all"
            ? "Every quest of the book is done or set aside."
            : "This goal is reached."}
        </p>
      ) : (
        <ol className="lines route">
          {route.steps.map((s) => (
            <li key={s.quest} className={s === first ? "next" : undefined}>
              <span className="line-main">
                <b>{s.title}</b>
                <small>
                  <Link href={`${baseHref}?chapter=${s.chapter.id}`}>{s.chapter.title}</Link>
                  {s.tasks.length > 0 && ` · ${s.tasks.join(", ")}`}
                </small>
                {s.blocked && <small className="error">Waits on a quest outside this goal.</small>}
              </span>
              <span className="line-figures">
                <span className="mono">
                  {span(s.minutes)}
                  {s.unlocks > 0 ? ` · opens ${s.unlocks}` : ""}
                </span>
                <span className="actions">
                  <button className="btn" disabled={busy} onClick={() => mark(s.quest, "done")}>
                    Done
                  </button>
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() => mark(s.quest, "skip")}
                    title="Move on without it; what waits on it opens anyway"
                  >
                    Set aside
                  </button>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="hint">
        Quests that open the most for the time come first, then the rest of their chapter.{" "}
        {route.pace.overall
          ? `Times follow your own pace (${route.pace.overall.toFixed(1)}× the guide, from ${route.pace.chapters} chapters).`
          : "Times are a guide until you have finished enough quests to measure your pace."}{" "}
        In game, <code>/ql next</code> gives the first of these.
      </p>
    </section>
  );
}
