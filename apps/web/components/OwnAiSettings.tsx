"use client";

import { useState } from "react";
import { CAP_MAX_USD, CAP_MIN_USD } from "@questline/ai/own";
import type { OwnAiView } from "@/lib/ownAi";
import { agentExeUrl, agentVersion } from "@/lib/agent-download";

const OUTCOME: Record<string, string> = {
  QUEUED: "Waiting for the key runner",
  RUNNING: "Running",
  OK: "Worked",
  FAILED: "Failed",
};

/**
 * A friend's own AI on /settings (7.5): rules only, or their Anthropic API key, under a monthly cap.
 * The key goes to the server once, is sealed there, and never comes back to the page.
 */
export function OwnAiSettings({ initial }: { initial: OwnAiView }) {
  const [view, setView] = useState(initial);
  const [key, setKey] = useState("");
  const [cap, setCap] = useState(String(initial.capUsd));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);

  const call = async (url: string, method: string, body?: object) => {
    setBusy(true);
    setNote("");
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    const out = (await res?.json().catch(() => ({}))) as Record<string, unknown>;
    setBusy(false);
    if (!res?.ok) {
      setNote((out.error as string) ?? "Could not save.");
      return null;
    }
    return out;
  };
  const save = async (body: object, done = "Saved.") => {
    const out = await call("/api/own-ai", "PUT", body);
    if (!out) return;
    setView(out as unknown as OwnAiView);
    setCap(String((out as unknown as OwnAiView).capUsd));
    setKey("");
    setNote(done);
  };
  const connect = async () => {
    const out = await call("/api/own-ai/pc", "POST");
    if (out) setCode(out.code as string);
  };
  const test = async () => {
    if (!(await call("/api/own-ai/test", "POST"))) return;
    setNote("Test sent. It takes a few seconds.");
    // Look again until the key runner answers.
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const res = await fetch("/api/own-ai").catch(() => null);
      if (!res?.ok) continue;
      const v = (await res.json()) as OwnAiView;
      setView(v);
      if (v.last && v.last.outcome !== "QUEUED" && v.last.outcome !== "RUNNING") break;
    }
  };

  const pct = Math.min(100, Math.round((view.spentUsd / view.capUsd) * 100));
  return (
    <>
      <div className="setting">
        <span>
          <b>Your AI</b>
          <small>
            The owner's plans serve only the owner. Bring your own key, run your jobs on your own
            plan on your PC, or use Questline with rules only.
          </small>
        </span>
        <div className="choices" role="group" aria-label="Your AI">
          <button
            type="button"
            aria-pressed={view.mode === "RULES_ONLY"}
            disabled={busy}
            onClick={() => void save({ mode: "RULES_ONLY" })}
          >
            Rules only
          </button>
          <button
            type="button"
            aria-pressed={view.mode === "OWN_API_KEY"}
            disabled={busy || !view.hint}
            title={view.hint ? undefined : "Save a key first"}
            onClick={() => void save({ mode: "OWN_API_KEY" })}
          >
            My API key
          </button>
          <button
            type="button"
            aria-pressed={view.mode === "OWN_PLAN_DESKTOP"}
            disabled={busy}
            onClick={() => void save({ mode: "OWN_PLAN_DESKTOP" })}
          >
            My plan, on my PC
          </button>
        </div>
      </div>
      {view.mode === "OWN_PLAN_DESKTOP" ? (
        <div className="setting">
          <span>
            <b>
              <span className={`pc-dot${view.pc.online ? " on" : ""}`} aria-hidden="true" />
              {view.pc.online ? "Your PC is on" : "Your PC is off"}
              {view.pc.waiting > 0 && ` · ${view.pc.waiting} waiting`}
            </b>
            <small>
              The agent runs your jobs with Claude Code or Antigravity, signed in on your PC. Jobs
              wait until it is on.
            </small>
          </span>
          <span className="row">
            <a className="btn ghost" href={agentExeUrl(agentVersion())}>
              Download for Windows
            </a>
            <button className="btn" disabled={busy} onClick={() => void connect()}>
              Connect my PC
            </button>
          </span>
        </div>
      ) : (
        <>
          <div className="setting">
            <span>
              <b>Anthropic API key</b>
              <small>
                {view.ready
                  ? "Sealed as soon as it reaches the server: this site cannot read it back. Only the key runner opens it, to run your jobs."
                  : "Keys cannot be saved yet: the server is not set up for them."}
              </small>
            </span>
            {view.hint ? (
              <span className="row">
                <span className="mono">Key {view.hint}</span>
                <button
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => void save({ removeKey: true }, "Key removed.")}
                >
                  Remove
                </button>
              </span>
            ) : (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save({ key }, "Key saved.");
                }}
              >
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="sk-ant-…"
                  aria-label="Anthropic API key"
                  value={key}
                  disabled={!view.ready}
                  onChange={(e) => setKey(e.target.value)}
                />
                <button className="btn" disabled={busy || !view.ready || !key.trim()}>
                  Save
                </button>
              </form>
            )}
          </div>
          <div className="setting">
            <span>
              <b>Monthly cap</b>
              <small>
                ${view.spentUsd.toFixed(2)} of ${view.capUsd} this month. At the cap, your jobs stop
                until the next month.
              </small>
              <span className={`meter${pct >= 80 ? " amber" : ""}`} style={{ marginTop: 6 }}>
                <b style={{ width: `${pct}%` }} />
              </span>
            </span>
            <span className="row">
              $
              <input
                type="number"
                min={CAP_MIN_USD}
                max={CAP_MAX_USD}
                aria-label="Monthly cap in US dollars"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                onBlur={() => Number(cap) !== view.capUsd && void save({ capUsd: Number(cap) })}
              />
            </span>
          </div>
        </>
      )}
      {view.mode !== "RULES_ONLY" && (
        <div className="setting">
          <span>
            <b>Test</b>
            <small>
              {view.last
                ? `${view.last.job}: ${view.mode === "OWN_PLAN_DESKTOP" && view.last.outcome === "QUEUED" ? "Waiting for your PC" : (OUTCOME[view.last.outcome] ?? view.last.outcome)}${view.last.error ? `. ${view.last.error}` : ""}`
                : `Runs a tiny job on your ${view.mode === "OWN_PLAN_DESKTOP" ? "PC" : "key"}.`}
            </small>
          </span>
          <button className="btn ghost" disabled={busy} onClick={() => void test()}>
            {view.mode === "OWN_PLAN_DESKTOP" ? "Test my PC" : "Test my key"}
          </button>
        </div>
      )}
      {code && (
        <div className="setting" role="status">
          <span>
            <b>Connection code</b>
            <small>Paste it into the agent when it asks. Shown once.</small>
          </span>
          <span className="invite">
            <input
              readOnly
              aria-label="Connection code"
              value={code}
              onFocus={(e) => e.target.select()}
            />
            <button className="btn" onClick={() => void navigator.clipboard?.writeText(code)}>
              Copy
            </button>
          </span>
        </div>
      )}
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
