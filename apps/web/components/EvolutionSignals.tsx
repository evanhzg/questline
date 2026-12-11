"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EvolutionView } from "@/lib/evolution";
import { openSocket } from "@/lib/socket";
import { useFormat } from "./Prefs";

const RECHECK_MS = 60_000;

const SIGNAL_META = {
  plateau: { label: "Plateau", tone: "amber" },
  acceleration: { label: "Acceleration", tone: "green" },
  fatigue: { label: "Fatigue", tone: "terra" },
  drift: { label: "Drift", tone: "amber" },
} as const;

function fmtMin(v: unknown): string {
  if (v === null) return "no limit";
  if (typeof v !== "number") return String(v);
  const h = Math.floor(v / 60);
  const m = v % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function fmtSetting(
  key: string,
  before: unknown,
  after: unknown,
): { label: string; value: string } {
  switch (key) {
    case "mode":
      return { label: "Planning mode", value: `${String(before)} → ${String(after)}` };
    case "maxPerDayMin":
      return { label: "Daily limit", value: `${fmtMin(before)} → ${fmtMin(after)}` };
    case "capPerGameMin":
      return { label: "Per game limit", value: `${fmtMin(before)} → ${fmtMin(after)}` };
    case "breakAfterMin":
      return { label: "Break interval", value: `${fmtMin(before)} → ${fmtMin(after)}` };
    case "breakMin":
      return { label: "Break length", value: `${fmtMin(before)} → ${fmtMin(after)}` };
    default:
      return { label: key, value: `${String(before)} → ${String(after)}` };
  }
}

function SignalCard({
  signal,
  busy,
  onDecide,
}: {
  signal: EvolutionView;
  busy: boolean;
  onDecide: (body: unknown) => void;
}) {
  const { stamp } = useFormat();
  const meta = SIGNAL_META[signal.signal];
  const initialTask =
    signal.action.op === "create_task"
      ? signal.action.task
      : signal.action.op === "drift_question"
        ? signal.action.suggestedTask
        : null;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(initialTask?.title ?? "");
  const [estimateMin, setEstimateMin] = useState(
    initialTask ? String(initialTask.estimateMin) : "30",
  );
  const [why, setWhy] = useState("");

  const parsedEstimate = Number(estimateMin);
  const validTask =
    title.trim().length > 0 &&
    Number.isInteger(parsedEstimate) &&
    parsedEstimate >= 5 &&
    parsedEstimate <= 1440;

  return (
    <article className="proposal evo-card">
      <div className="evo-head">
        <span className={`eyebrow ${meta.tone}`}>{meta.label}</span>
        <span className="when">
          Detected{" "}
          <time dateTime={signal.createdAt} suppressHydrationWarning>
            {stamp(signal.createdAt)}
          </time>
        </span>
      </div>
      <p className="why">{signal.title}</p>
      <p className="evo-reason">{signal.reason}</p>

      <dl className="evo-evidence" aria-label="Cited evidence">
        {signal.evidence.metrics.map((m) => (
          <div key={m.label}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>

      {initialTask && (
        <div className="evo-detail">
          <div className="line">
            <span>
              <b>{title || initialTask.title}</b>
              <small>
                {[
                  initialTask.gameKey,
                  initialTask.project,
                  `${estimateMin || initialTask.estimateMin} min`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <button
              type="button"
              className="quiet"
              aria-expanded={editing}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? "Close" : "Edit"}
            </button>
          </div>
          {editing && (
            <div className="edit">
              <label className="wide">
                Quest title
                <input
                  type="text"
                  maxLength={300}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label>
                Estimate (min)
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={estimateMin}
                  onChange={(e) => setEstimateMin(e.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      )}

      {signal.action.op === "pull_goals" && (
        <ul>
          {signal.action.tasks.map((t) => (
            <li key={t.taskId}>
              <b>{t.title}</b>
              <small>
                {[
                  t.proposedDueAt &&
                    t.dueAt &&
                    `Due ${t.dueAt.slice(0, 10)} → ${t.proposedDueAt.slice(0, 10)}`,
                  t.proposedPriority !== t.priority &&
                    `Priority ${t.priority} → ${t.proposedPriority}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </li>
          ))}
        </ul>
      )}

      {signal.action.op === "tune_planner" && (
        <ul>
          {Object.entries(signal.action.after).map(([key, after]) => {
            const row = fmtSetting(
              key,
              (signal.action as { before: Record<string, unknown> }).before[key],
              after,
            );
            return (
              <li key={key}>
                <b>{row.label}</b>
                <small>{row.value}</small>
              </li>
            );
          })}
        </ul>
      )}

      <div className="actions">
        {signal.action.op === "create_task" && (
          <button
            type="button"
            className="btn"
            disabled={busy || !validTask}
            onClick={() =>
              onDecide({
                action: "accept",
                title: title.trim(),
                estimateMin: parsedEstimate,
              })
            }
          >
            Add drill
          </button>
        )}
        {signal.action.op === "pull_goals" && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onDecide({ action: "accept" })}
          >
            Pull goals forward
          </button>
        )}
        {signal.action.op === "tune_planner" && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onDecide({ action: "accept" })}
          >
            Soften tuning &amp; re-plan
          </button>
        )}
        {signal.action.op === "drift_question" && (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy || !validTask}
              onClick={() =>
                onDecide({
                  action: "add_goal",
                  title: title.trim(),
                  estimateMin: parsedEstimate,
                })
              }
            >
              Add quest &amp; re-plan
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => onDecide({ action: "keep_goals", replan: true })}
            >
              Keep current goals
            </button>
          </>
        )}
        <input
          type="text"
          aria-label="Why you are dismissing it (optional)"
          placeholder="Why not? (optional)"
          maxLength={500}
          value={why}
          onChange={(e) => setWhy(e.target.value)}
        />
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => onDecide({ action: "reject", reason: why.trim() || undefined })}
        >
          Dismiss
        </button>
      </div>
    </article>
  );
}

/**
 * Evolution signals (7.2): plateau, acceleration, fatigue and drift proposals citing their evidence.
 * Shows on /planner (with an on-demand check button) and on Home when signals are waiting.
 */
export function EvolutionSignals({
  initial,
  socketToken,
  allowScan = false,
}: {
  initial: EvolutionView[];
  socketToken: string;
  allowScan?: boolean;
}) {
  const router = useRouter();
  const [signals, setSignals] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch("/api/evolution", { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { signals: EvolutionView[] };
    setSignals(data.signals);
  }, []);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("proposal.changed", onChange);
    socket.on("plan.changed", onChange);
    window.addEventListener("focus", onChange);
    const timer = setInterval(onChange, RECHECK_MS);
    return () => {
      socket.off("proposal.changed", onChange);
      socket.off("plan.changed", onChange);
      window.removeEventListener("focus", onChange);
      clearInterval(timer);
      release();
    };
  }, [socketToken, reload]);

  const scan = async () => {
    setScanning(true);
    setError(null);
    setNote(null);
    const res = await fetch("/api/evolution", { method: "POST" }).catch(() => null);
    setScanning(false);
    if (!res?.ok) {
      setError("Could not check evolution signals.");
      return;
    }
    const data = (await res.json()) as {
      scan: { detected: number; created: number; skippedCooldown: number };
      signals: EvolutionView[];
    };
    setSignals(data.signals);
    if (data.scan.created === 0) {
      setNote(
        data.scan.skippedCooldown > 0
          ? "No new signals (recent ones are on cooldown)."
          : "No evolution signals right now.",
      );
    }
  };

  const decide = async (id: string, body: unknown) => {
    setBusy(true);
    setError(null);
    setNote(null);
    const res = await fetch(`/api/evolution/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      const data = (await res.json()) as { signals: EvolutionView[] };
      setSignals(data.signals);
      router.refresh();
    } else if (res?.status === 404) {
      setError("That signal was already answered on another screen.");
      await reload();
    } else {
      setError("That was not saved. Try again.");
    }
  };

  if (signals.length === 0 && !error && !allowScan) return null;

  if (signals.length === 0 && !error && allowScan) {
    return (
      <div className="evo-bar">
        <span className="hint">
          {note ?? "Evolution signals scan metrics, sessions, check-ins and skips."}
        </span>
        <button type="button" className="btn ghost" disabled={scanning} onClick={() => void scan()}>
          {scanning ? "Checking…" : "Check signals"}
        </button>
      </div>
    );
  }

  return (
    <section className="proposals evolution" aria-label="Evolution signals">
      <div className="evo-title-row">
        <h2>
          Evolution <em>signals</em>
        </h2>
        {allowScan && (
          <button
            type="button"
            className="btn ghost"
            disabled={scanning || busy}
            onClick={() => void scan()}
          >
            {scanning ? "Checking…" : "Check signals"}
          </button>
        )}
      </div>
      {note && <p className="hint">{note}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {signals.map((s) => (
        <SignalCard key={s.id} signal={s} busy={busy} onDecide={(b) => void decide(s.id, b)} />
      ))}
    </section>
  );
}
