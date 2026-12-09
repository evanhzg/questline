"use client";

import { useState } from "react";
import {
  PLAN_LIMITS,
  USAGE_BOUNDS,
  USAGE_KEYS,
  type AiSettingsChange,
  type UsageKey,
} from "@questline/ai";
import type { AiView, ApprovalView } from "@/lib/ai";
import { useFormat } from "./Prefs";

const MODE = { normal: "Normal", lean: "Lean", paused: "Claude paused" } as const;
const MODE_TONE = { normal: "on", lean: "boxed", paused: "warn" } as const;

const LIMIT: Record<UsageKey, { label: string; about: string; unit: string }> = {
  scheduledPct: {
    label: "Scheduled jobs",
    about:
      "The nightly goals, reviews, debriefs and pack checks. Once they have used this, they run without Claude until the reset.",
    unit: "% of the week",
  },
  interactivePct: {
    label: "Answers on demand",
    about: "Quick answers, @ai comments and coach chat. Once used, Gemini answers or none does.",
    unit: "% of the week",
  },
  leanAhead: {
    label: "Lean mode",
    about: "Lighter models once your week is this far ahead of pace.",
    unit: "points ahead",
  },
  pauseAhead: {
    label: "Claude paused, by pace",
    about: "No Claude jobs once your week is this far ahead of pace.",
    unit: "points ahead",
  },
  pauseWeekPct: {
    label: "Claude paused, by use",
    about: "No Claude jobs once this much of your week is used, whatever the pace.",
    unit: "% of the week",
  },
  fiveHourCeiling: {
    label: "5-hour window",
    about: "No job starts above this; answers on demand take their lighter model.",
    unit: "% of the window",
  },
  askAbovePct: {
    label: "Ask above",
    about: "A job measured to cost more than this waits for your OK.",
    unit: "% of the week",
  },
};
const GROUPS: { title: string; about: string; keys: UsageKey[] }[] = [
  {
    title: "Budget",
    about:
      "The share of your week Questline's AI may use. The rest, at least 80%, is yours. Gemini runs on your Google plan and does not count here.",
    keys: ["scheduledPct", "interactivePct"],
  },
  {
    title: "Limits",
    about: "When the AI slows down. Pace is the share of your week used against the share passed.",
    keys: ["leanAhead", "pauseAhead", "pauseWeekPct", "fiveHourCeiling"],
  },
];

const pct = (n: number | null) => (n === null ? "?" : `${Math.round(n * 10) / 10}%`);

function LimitRow({
  k,
  value,
  save,
}: {
  k: UsageKey;
  value: number;
  save: (c: AiSettingsChange) => Promise<boolean>;
}) {
  const [text, setText] = useState(String(value));
  const info = LIMIT[k];
  const b = USAGE_BOUNDS[k];
  const n = Number(text);
  const changed = text.trim() !== "" && Number.isFinite(n) && n !== value;
  const commit = async () => {
    if (!changed) return setText(String(value));
    if (!(await save({ usage: { [k]: n } }))) setText(String(value));
  };
  return (
    <div className="setting">
      <span>
        <b>{info.label}</b>
        <small>
          {info.about} The plan: {PLAN_LIMITS[k]}, the most it can be.
        </small>
      </span>
      <span className="row">
        <input
          type="number"
          inputMode="decimal"
          aria-label={`${info.label}, ${info.unit}`}
          min={b.min}
          max={b.max}
          step={k === "askAbovePct" ? 0.5 : 1}
          value={text}
          style={{ width: "6em" }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
          }}
        />
        <small>{info.unit}</small>
      </span>
    </div>
  );
}

function Approval({
  a,
  resetKnown,
  answer,
}: {
  a: ApprovalView;
  resetKnown: boolean;
  answer: (id: string, action: "approve" | "lighter" | "later" | "cancel") => void;
}) {
  const fmt = useFormat();
  return (
    <div className="setting">
      <span>
        <b>{a.label}</b>
        <small>
          {a.route}, queued {fmt.stamp(a.queuedAt)}.{a.note ? ` ${a.note}.` : ""}
        </small>
      </span>
      <span className="row">
        <button type="button" className="btn" onClick={() => answer(a.id, "approve")}>
          Approve
        </button>
        {a.lighter && (
          <button type="button" className="btn ghost" onClick={() => answer(a.id, "lighter")}>
            {a.lighter} instead
          </button>
        )}
        <button
          type="button"
          className="btn ghost"
          disabled={!resetKnown}
          title={resetKnown ? undefined : "No usage reading yet: the reset time is not known."}
          onClick={() => answer(a.id, "later")}
        >
          After the reset
        </button>
        <button type="button" className="btn ghost" onClick={() => answer(a.id, "cancel")}>
          Cancel
        </button>
      </span>
    </div>
  );
}

/** AI usage on /settings (4.3): the week's budget shares, the governor's limits and approvals. */
export function AiUsageSettings({ initial }: { initial: AiView }) {
  const [view, setView] = useState(initial);
  const [note, setNote] = useState("");
  const fmt = useFormat();
  const { usage, settings } = view;
  const limits = settings.usage;

  const send = async (url: string, method: "PUT" | "POST", body: unknown, done: string) => {
    setNote("");
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as Partial<AiView> & { error?: string };
    if (!res?.ok || !json.settings) {
      setNote(json.error ?? "Could not save.");
      return false;
    }
    setView(json as AiView);
    setNote(done);
    return true;
  };
  const save = (change: AiSettingsChange) =>
    send("/api/ai/settings", "PUT", change, "Saved. The runner uses it from its next job.");
  const answer = (id: string, action: "approve" | "lighter" | "later" | "cancel") =>
    void send(
      `/api/ai/approvals/${encodeURIComponent(id)}`,
      "POST",
      { action },
      {
        approve: "Approved: it runs when the runner next looks.",
        lighter: "Approved on the cheaper option.",
        later: "Approved for after the weekly reset.",
        cancel: "Cancelled.",
      }[action],
    );

  const atPlan = USAGE_KEYS.every((k) => limits[k] === PLAN_LIMITS[k]);
  const share = (spent: number, max: number) =>
    max === 0 ? "set to 0%" : `${pct(spent)} of its ${max}%`;

  return (
    <>
      <div className="setting">
        <span>
          <b>This week</b>
          <small>
            {usage.weekPct === null
              ? "No usage reading yet: the status line or a first AI run gives one."
              : `${pct(usage.weekPct)} of your week used, ${pct(usage.passedPct)} of it passed (${usage.reason})` +
                (usage.weekResetsAt ? `; resets ${fmt.stamp(usage.weekResetsAt)}.` : ".")}{" "}
            Questline&apos;s runs: scheduled {share(usage.spent.scheduled, limits.scheduledPct)}, on
            demand {share(usage.spent.interactive, limits.interactivePct)}.
            {usage.stale && usage.weekPct !== null && " The reading is old: heavier jobs wait."}
          </small>
        </span>
        <span className={`tag ${MODE_TONE[usage.mode]}`}>{MODE[usage.mode]}</span>
      </div>
      {GROUPS.map((g) => (
        <div key={g.title}>
          <div className="section-head">
            <h2>
              <em>{g.title}</em>
            </h2>
          </div>
          <p className="meta">{g.about}</p>
          {g.keys.map((k) => (
            // Keyed on the value, so a saved or refused change resets the field.
            <LimitRow key={`${k}:${limits[k]}`} k={k} value={limits[k]} save={save} />
          ))}
        </div>
      ))}
      <div className="section-head">
        <h2>
          <em>Approvals</em>
        </h2>
      </div>
      <p className="meta">
        What waits for your OK. Opus jobs ask until they are measured, and the master walkthrough
        always asks. Each limit here can be made stricter than the plan, not looser.
      </p>
      <LimitRow
        key={`askAbovePct:${limits.askAbovePct}`}
        k="askAbovePct"
        value={limits.askAbovePct}
        save={save}
      />
      {view.jobs.map((j) => {
        const on = j.alwaysAsk || settings.askFirst.includes(j.job);
        return (
          <div className="setting" key={j.job}>
            <span>
              <b>{j.label}: ask first</b>
              <small>
                {j.alwaysAsk
                  ? "The plan has it ask before every run."
                  : on
                    ? "Waits for your OK before every run."
                    : "Runs on its own within the limits above."}
              </small>
            </span>
            <button
              type="button"
              className={`btn ${on ? "" : "ghost"}`}
              aria-pressed={on}
              disabled={j.alwaysAsk}
              onClick={() => void save({ askFirst: { [j.job]: !on } })}
            >
              {on ? "On" : "Off"}
            </button>
          </div>
        );
      })}
      {!atPlan && (
        <div className="setting">
          <span>
            <b>Plan&apos;s limits</b>
            <small>Put the budget, limits and the ask threshold back to the plan&apos;s.</small>
          </span>
          <button type="button" className="btn ghost" onClick={() => void save({ usage: null })}>
            Reset
          </button>
        </div>
      )}
      <div className="section-head" id="approvals">
        <h2>
          <em>Waiting for your OK</em>
        </h2>
      </div>
      {view.approvals.length === 0 ? (
        <p className="meta">Nothing is waiting.</p>
      ) : (
        view.approvals.map((a) => (
          <Approval key={a.id} a={a} resetKnown={usage.weekResetsAt !== null} answer={answer} />
        ))
      )}
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
