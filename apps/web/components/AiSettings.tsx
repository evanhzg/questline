"use client";

import { useState } from "react";
import {
  DEFAULT_JOB,
  EFFORTS,
  MODEL_KEYS,
  signInState,
  type AiSettingsChange,
  type Effort,
  type ModelKey,
  type Provider,
  type ProviderStatus,
  type SignIn,
} from "@questline/ai";
import type { AiJobView, AiView } from "@/lib/ai";

const MODEL_NAME: Record<ModelKey, string> = {
  haiku: "Haiku 5.5",
  sonnet: "Sonnet 5.5",
  opus: "Opus 5.5",
};
const PROVIDER: Record<Provider, { name: string; plan: string; setup: string }> = {
  claude: {
    name: "Claude",
    plan: "Your Claude Pro plan, through Claude Code on the server.",
    setup: "Sign it in on the server: deploy/README.md, AI runner.",
  },
  gemini: {
    name: "Gemini",
    plan: "Your Google AI Pro plan, through agy on the server.",
    setup: "Set up and sign in agy on the server: deploy/README.md, Gemini.",
  },
};
const STATE: Record<SignIn, [label: string, tone: string]> = {
  "signed-in": ["Signed in", "on"],
  "signed-out": ["Signed out", "warn"],
  "not-installed": ["Not set up", "warn"],
  unknown: ["Unknown", ""],
  off: ["Off", ""],
};

function age(iso: string | null) {
  if (!iso) return null;
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return min < 60 * 48 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
}

/** One line on what the runner saw of a provider. */
function providerLine(p: Provider, state: SignIn, s: ProviderStatus): string {
  const ok = age(s.lastOkAt);
  const failed = age(s.lastFailAt);
  if (state === "off") return "Turned off: its jobs go to the other AI, or run without AI.";
  if (state === "not-installed") return PROVIDER[p].setup;
  if (state === "signed-out")
    return `Its last run could not sign in (${failed}). ${PROVIDER[p].setup}`;
  const parts: string[] = [];
  if (ok) parts.push(`Last run worked ${ok}.`);
  else parts.push("Known after its first run.");
  if (s.lastFailAt && (!s.lastOkAt || s.lastFailAt > s.lastOkAt))
    parts.push(`Last failure ${failed}: ${s.lastError ?? "no reason given"}`);
  if (s.pausedUntil && new Date(s.pausedUntil) > new Date())
    parts.push(
      `Set aside until ${new Date(s.pausedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`,
    );
  return parts.join(" ");
}

function JobRow({
  j,
  view,
  save,
}: {
  j: AiJobView;
  view: AiView;
  save: (c: AiSettingsChange) => void;
}) {
  const s = view.settings.jobs[j.job] ?? DEFAULT_JOB;
  const set = (v: Partial<typeof s> | null) => save({ jobs: { [j.job]: v } });
  const table =
    j.provider === "claude"
      ? `${MODEL_NAME[j.tableModel!]} at ${j.tableEffort}`
      : `Gemini at ${j.tableEffort}`;
  const changed = s.model !== null || s.effort !== null;
  return (
    <div className="setting">
      <span>
        <b>{j.label}</b>
        <small>
          {j.about} The plan: {table}
          {j.alwaysAsk ? ", and it always asks first" : ""}.
        </small>
      </span>
      <span className="row">
        {j.provider === "claude" && (
          <select
            aria-label={`${j.label}: model`}
            value={s.model ?? ""}
            disabled={s.off}
            onChange={(e) => set({ model: (e.target.value || null) as ModelKey | null })}
          >
            <option value="">Plan ({MODEL_NAME[j.tableModel!]})</option>
            {MODEL_KEYS.map((m) => (
              <option key={m} value={m}>
                {MODEL_NAME[m]}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={`${j.label}: effort`}
          value={s.effort ?? ""}
          disabled={s.off}
          onChange={(e) => set({ effort: (e.target.value || null) as Effort | null })}
        >
          <option value="">Plan ({j.tableEffort})</option>
          {EFFORTS.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        {changed && !s.off && (
          <button
            type="button"
            className="btn ghost"
            onClick={() => set({ model: null, effort: null })}
          >
            Plan&apos;s
          </button>
        )}
        <button
          type="button"
          className={`btn ${s.off ? "ghost" : ""}`}
          aria-pressed={!s.off}
          onClick={() => set({ off: !s.off })}
        >
          {s.off ? "Off" : "On"}
        </button>
      </span>
    </div>
  );
}

/** AI management on /settings (4.2): each provider's sign-in and on/off, and each job's model, effort and on/off. */
export function AiSettings({ initial }: { initial: AiView }) {
  const [view, setView] = useState(initial);
  const [note, setNote] = useState("");
  const { status, settings, quiet } = view;

  const save = async (change: AiSettingsChange) => {
    setNote("");
    const res = await fetch("/api/ai/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as Partial<AiView> & { error?: string };
    if (!res?.ok || !body.settings) return setNote(body.error ?? "Could not save.");
    setView(body as AiView);
    setNote("Saved. The runner uses it from its next job.");
  };

  const runner = quiet
    ? status.seenAt
      ? `Not heard from since ${age(status.seenAt)}: the runner may be stopped. What follows may be out of date.`
      : "Not heard from yet: the runner fills this in once it runs (4.2.0 or later)."
    : status.executor && !status.executor.reachable
      ? `Running, but the AI executor does not answer: ${status.executor.error ?? "no reason given"}. Jobs wait until it does.`
      : `Running, last heard from ${age(status.seenAt)}.`;
  const geminiFirst = status.order === "gemini-first";
  const bothOff = !settings.providers.claude && !settings.providers.gemini;

  return (
    <>
      <div className="setting">
        <span>
          <b>Runner</b>
          <small>
            {runner}
            {status.order &&
              (geminiFirst
                ? " Gemini goes first while it works; Claude takes a job when Gemini is set aside."
                : " Claude goes first, by the routing table.")}
          </small>
        </span>
        <span className={`tag ${quiet ? "warn" : "on"}`}>{quiet ? "Quiet" : "Running"}</span>
      </div>
      {(["claude", "gemini"] as const).map((p) => {
        const state = signInState(status, settings, p);
        const [label, tone] = STATE[state];
        return (
          <div className="setting" key={p}>
            <span>
              <b>{PROVIDER[p].name}</b>
              <small>
                {PROVIDER[p].plan} {providerLine(p, state, status[p])}
              </small>
            </span>
            <span className="row">
              <span className={`tag ${tone}`}>{label}</span>
              <button
                type="button"
                className={`btn ${settings.providers[p] ? "" : "ghost"}`}
                aria-pressed={settings.providers[p]}
                onClick={() => void save({ providers: { [p]: !settings.providers[p] } })}
              >
                {settings.providers[p] ? "On" : "Off"}
              </button>
            </span>
          </div>
        );
      })}
      {bothOff && (
        <p className="meta" role="note">
          Both AIs are off: jobs are skipped, and the planner packs your day without AI goals.
        </p>
      )}
      <div className="section-head">
        <h2>
          <em>Jobs</em>
        </h2>
      </div>
      <p className="meta">
        Model and effort for each job, or off. Lean and paused modes never make a job heavier than
        your choice; Opus jobs ask first until they are measured.
        {geminiFirst &&
          " With Gemini first, the model you choose serves when Gemini is set aside; Gemini takes the effort."}{" "}
        Other jobs appear here as they are built.
      </p>
      {view.jobs.map((j) => (
        <JobRow key={j.job} j={j} view={view} save={(c) => void save(c)} />
      ))}
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
