"use client";

import { useCallback, useEffect, useState } from "react";
import type { AppliedLine } from "@questline/planner/autonomy";
import { openSocket } from "@/lib/socket";
import { useFormat } from "./Prefs";

/**
 * "Done by the AI" (7.1): what the AI changed on its own in the last two days (areas at L2 or L3), each
 * with its Undo. Folded to one line; the daily digest opens it at #ai-changes. Shows nothing when empty.
 */
export function AiChanges({
  initial,
  socketToken,
  onChanged,
}: {
  initial: AppliedLine[];
  socketToken: string;
  onChanged: () => void;
}) {
  const { stamp } = useFormat();
  const [lines, setLines] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch("/api/proposals/applied").catch(() => null);
    if (res?.ok) setLines((await res.json()) as AppliedLine[]);
  }, []);

  useEffect(() => {
    if (window.location.hash === "#ai-changes") setOpen(true);
    const { socket, release } = openSocket(socketToken);
    const onChange = () => void reload();
    socket.on("proposal.changed", onChange);
    socket.on("task.changed", onChange);
    return () => {
      socket.off("proposal.changed", onChange);
      socket.off("task.changed", onChange);
      release();
    };
  }, [socketToken, reload]);

  const undo = async (l: AppliedLine) => {
    const key = `${l.proposalId}:${l.index}`;
    setBusy(key);
    setNote(null);
    const res = await fetch(`/api/proposals/${l.proposalId}/undo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ index: l.index }),
    }).catch(() => null);
    if (res?.ok) {
      setLines((await res.json()) as AppliedLine[]);
      onChanged();
    } else {
      const body = (await res?.json().catch(() => ({}))) as { error?: string };
      setNote(body.error ?? "That was not undone. Try again.");
      await reload();
    }
    setBusy(null);
  };

  const live = lines.filter((l) => !l.undone);
  if (!lines.length) return null;
  return (
    <section className="ai-changes" id="ai-changes" aria-label="Done by the AI">
      <button className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="seal-dot" aria-hidden="true" />
        <b>{live.length}</b> {live.length === 1 ? "change" : "changes"} by the AI
        <small>last 2 days</small>
        <span className="chev" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && (
        <ul>
          {lines.map((l) => (
            <li key={`${l.proposalId}:${l.index}`} className={l.undone ? "undone" : undefined}>
              <span className="area">{l.areaLabel}</span>
              <span className="what">{l.text}</span>
              <time dateTime={l.at} suppressHydrationWarning>
                {stamp(l.at)}
              </time>
              {l.undone ? (
                <em>Undone</em>
              ) : (
                <button
                  className="quiet"
                  disabled={busy !== null}
                  onClick={() => void undo(l)}
                  aria-label={`Undo: ${l.text}`}
                >
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p className="error" role="alert">
          {note}
        </p>
      )}
    </section>
  );
}
