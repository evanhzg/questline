"use client";

import { useState } from "react";
import { BUDGET_MAX, LEVELS, type Level } from "@questline/planner/levels";
import type { AutonomyView, AreaView } from "@/lib/autonomy";

const pct = (a: AreaView) => {
  const total = a.accepted + a.rejected;
  return total ? Math.round((a.accepted / total) * 100) : null;
};

/**
 * AI autonomy on /settings (7.1): a level per area, L0 to L3, two weeks of acceptance as a bar, and
 * the suggestion to move up once an area has earned it. Each change saves at once.
 */
export function AutonomySettings({ initial }: { initial: AutonomyView }) {
  const [view, setView] = useState(initial);
  const [budget, setBudget] = useState(String(initial.budget));
  const [note, setNote] = useState("");

  const save = async (edit: object) => {
    setNote("");
    const res = await fetch("/api/autonomy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edit),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as Partial<AutonomyView> & {
      error?: string;
    };
    if (!res?.ok || !body.areas) return setNote(body.error ?? "Could not save.");
    setView(body as AutonomyView);
    setBudget(String(body.budget));
    setNote("Saved.");
  };

  return (
    <>
      <ol className="levels" aria-label="What each level lets the AI do">
        {LEVELS.map((l) => (
          <li key={l.level}>
            <b>L{l.level}</b> {l.name}
            <small>{l.does}</small>
          </li>
        ))}
      </ol>
      <ul className="autonomy">
        {view.areas.map((a) => {
          const p = pct(a);
          const next = (a.level + 1) as Level;
          return (
            <li key={a.area} className={a.promote ? "ready" : undefined}>
              <span className="name">
                <b>{a.label}</b>
                <small>
                  {a.set ? LEVELS[a.level]!.name : `${LEVELS[a.level]!.name} (default)`}
                </small>
              </span>
              <span
                className="rate"
                title={`${a.accepted} kept, ${a.rejected} turned down in two weeks`}
              >
                <span className={`meter${p !== null && p < 80 ? " amber" : ""}`}>
                  <b style={{ width: `${p ?? 0}%` }} />
                </span>
                <small className="mono">{p === null ? "–" : `${p}%`}</small>
              </span>
              <div className="choices" role="group" aria-label={`${a.label} level`}>
                {LEVELS.map((l) => (
                  <button
                    key={l.level}
                    type="button"
                    title={`${l.name}: ${l.does}`}
                    aria-pressed={a.level === l.level}
                    onClick={() => void save({ area: a.area, level: l.level })}
                  >
                    L{l.level}
                  </button>
                ))}
              </div>
              {a.promote && (
                <span className="promote">
                  <button className="btn" onClick={() => void save({ area: a.area, level: next })}>
                    Move to L{next} {LEVELS[next]!.name}
                  </button>
                  <button
                    className="quiet"
                    aria-label={`Not now for ${a.label}`}
                    onClick={() => void save({ dismiss: a.area })}
                  >
                    Not now
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="setting">
        <span>
          <b>L3 daily budget</b>
          <small>
            Changes the AI may apply on its own per area in 24 hours. Past it, they wait.
          </small>
        </span>
        <span className="row">
          <input
            type="number"
            min={1}
            max={BUDGET_MAX}
            aria-label="L3 daily budget"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            onBlur={() => Number(budget) !== view.budget && void save({ budget: Number(budget) })}
          />
        </span>
      </div>
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
