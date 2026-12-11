"use client";

import { useCallback, useEffect, useState } from "react";
import type { PendingProposal } from "@/lib/proposals";
import { openSocket } from "@/lib/socket";
import { useFormat } from "./Prefs";

export type ProposalView = Omit<PendingProposal, "createdAt"> & { createdAt: string };

/** The AI's server cannot signal this page yet, so it also looks again now and then. */
const RECHECK_MS = 60_000;

interface Draft {
  ticked: boolean;
  editing: boolean;
  title: string;
  detail: string;
  estimateMin: string;
  priority: string;
}

const draftOf = (t: ProposalView["tasks"][number]): Draft => ({
  // A task you already have comes unticked.
  ticked: !t.duplicate,
  editing: false,
  title: t.title,
  detail: t.detail ?? "",
  estimateMin: t.estimateMin == null ? "" : String(t.estimateMin),
  priority: String(t.priority ?? 0),
});

const whole = (v: string, min: number, max: number) =>
  Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;

const valid = (d: Draft) =>
  d.title.trim() !== "" &&
  (d.estimateMin === "" || whole(d.estimateMin, 0, 100000)) &&
  whole(d.priority || "0", -100, 100);

function Card({
  proposal,
  busy,
  onDecide,
}: {
  proposal: ProposalView;
  busy: boolean;
  onDecide: (body: unknown) => void;
}) {
  const { stamp } = useFormat();
  const [drafts, setDrafts] = useState(() => proposal.tasks.map(draftOf));
  const [lineTicks, setLineTicks] = useState(() => proposal.lines.map(() => true));
  const [why, setWhy] = useState("");
  const set = (i: number, change: Partial<Draft>) =>
    setDrafts((all) => all.map((d, j) => (j === i ? { ...d, ...change } : d)));
  const ticked = drafts.filter((d) => d.ticked);
  const tickedLines = lineTicks.filter(Boolean).length;
  const count = ticked.length + tickedLines;

  const accept = () =>
    onDecide({
      action: "accept",
      tasks: [
        ...drafts.flatMap((d, i) =>
          d.ticked
            ? [
                {
                  // The change's place in the proposal, not in this list.
                  index: proposal.tasks[i]!.index,
                  title: d.title.trim(),
                  detail: d.detail.trim() ? d.detail : null,
                  estimateMin: d.estimateMin === "" ? null : Number(d.estimateMin),
                  priority: Number(d.priority || 0),
                },
              ]
            : [],
        ),
        ...proposal.lines.flatMap((l, i) => (lineTicks[i] ? [{ index: l.index }] : [])),
      ],
    });

  return (
    <article className="proposal">
      <p className="why">{proposal.reason}</p>
      <p className="when">
        Suggested{" "}
        <time dateTime={proposal.createdAt} suppressHydrationWarning>
          {stamp(proposal.createdAt)}
        </time>
        {" · "}
        {proposal.areaLabel}
      </p>
      <ul>
        {proposal.tasks.map((t, i) => {
          const d = drafts[i]!;
          const facts = [
            t.gameKey,
            t.project,
            d.estimateMin && `${d.estimateMin} min`,
            Number(d.priority) !== 0 && `priority ${d.priority}`,
            t.dueAt && `due ${t.dueAt.slice(0, 10)}`,
          ].filter(Boolean);
          return (
            <li key={i}>
              <div className="line">
                <label>
                  <input
                    type="checkbox"
                    checked={d.ticked}
                    onChange={(e) => set(i, { ticked: e.target.checked })}
                  />
                  <span>
                    <b>{d.title || "No title"}</b>
                    {t.parent && <small>Subtask of {t.parent}</small>}
                    {t.duplicate && <em>Already on your list</em>}
                    {facts.length > 0 && <small>{facts.join(" · ")}</small>}
                    {!d.editing && d.detail && <small className="notes">{d.detail}</small>}
                  </span>
                </label>
                <button
                  className="quiet"
                  aria-expanded={d.editing}
                  aria-label={`${d.editing ? "Close" : "Edit"} ${t.title}`}
                  onClick={() => set(i, { editing: !d.editing })}
                >
                  {d.editing ? "Close" : "Edit"}
                </button>
              </div>
              {d.editing && (
                <div className="edit">
                  <label className="wide">
                    Title
                    <input
                      type="text"
                      maxLength={300}
                      value={d.title}
                      onChange={(e) => set(i, { title: e.target.value })}
                    />
                  </label>
                  <label>
                    Estimate (min)
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={d.estimateMin}
                      onChange={(e) => set(i, { estimateMin: e.target.value })}
                    />
                  </label>
                  <label>
                    Priority
                    <input
                      type="number"
                      min={-100}
                      max={100}
                      value={d.priority}
                      onChange={(e) => set(i, { priority: e.target.value })}
                    />
                  </label>
                  <label className="wide">
                    Notes
                    <textarea
                      maxLength={5000}
                      value={d.detail}
                      onChange={(e) => set(i, { detail: e.target.value })}
                    />
                  </label>
                </div>
              )}
            </li>
          );
        })}
        {proposal.lines.map((l, i) => (
          <li key={`l${l.index}`}>
            <div className="line">
              <label>
                <input
                  type="checkbox"
                  checked={lineTicks[i]}
                  onChange={(e) =>
                    setLineTicks((all) => all.map((v, j) => (j === i ? e.target.checked : v)))
                  }
                />
                <span>
                  <b>{l.text}</b>
                </span>
              </label>
            </div>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button
          className="btn"
          disabled={busy || count === 0 || !ticked.every(valid)}
          onClick={accept}
        >
          {tickedLines
            ? `Accept ${count}`
            : `Add ${ticked.length} ${ticked.length === 1 ? "quest" : "quests"}`}
        </button>
        <input
          type="text"
          aria-label="Why you are rejecting it (optional)"
          placeholder="Why not? (optional)"
          maxLength={500}
          value={why}
          onChange={(e) => setWhy(e.target.value)}
        />
        <button
          className="btn ghost"
          disabled={busy}
          onClick={() => onDecide({ action: "reject", reason: why.trim() || undefined })}
        >
          Reject all
        </button>
      </div>
    </article>
  );
}

/** The AI's suggestions, above the task list. Shows nothing when none are waiting. */
export function Proposals({
  initial,
  socketToken,
  onAdded,
}: {
  initial: ProposalView[];
  socketToken: string;
  onAdded: () => void;
}) {
  const [proposals, setProposals] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch("/api/proposals").catch(() => null);
    if (res?.ok) setProposals((await res.json()) as ProposalView[]);
  }, []);

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("proposal.changed", onChange);
    socket.on("task.changed", onChange);
    window.addEventListener("focus", onChange);
    const timer = setInterval(onChange, RECHECK_MS);
    return () => {
      socket.off("proposal.changed", onChange);
      socket.off("task.changed", onChange);
      window.removeEventListener("focus", onChange);
      clearInterval(timer);
      release();
    };
  }, [socketToken, reload]);

  const decide = async (id: string, body: unknown) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/proposals/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (res?.ok) {
      setProposals((await res.json()) as ProposalView[]);
      onAdded();
    } else if (res?.status === 404) {
      setError("That proposal was already decided on another screen.");
      await reload();
    } else {
      setError("That was not saved. Try again.");
    }
    setBusy(false);
  };

  if (proposals.length === 0 && !error) return null;
  return (
    <section className="proposals" aria-label="Suggested by the AI">
      <h2>
        Waiting for <em>your review</em>
      </h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {proposals.map((p) => (
        <Card key={p.id} proposal={p} busy={busy} onDecide={(b) => void decide(p.id, b)} />
      ))}
    </section>
  );
}
