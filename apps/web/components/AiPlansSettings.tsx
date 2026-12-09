"use client";

import { useState } from "react";
import {
  PLAN_LIMITS_MAX,
  PLAN_NAME_MAX,
  RENEWAL_SOON_DAYS,
  type PlanEntry,
  type Provider,
} from "@questline/ai";
import type { AiPlansView } from "@/lib/aiPlans";
import { useFormat } from "./Prefs";

const NAMES: Record<Provider, { name: string; hint: string }> = {
  claude: { name: "Claude", hint: "for example Max 5x" },
  gemini: { name: "Gemini", hint: "for example Google AI Pro" },
};

function PlanRow({
  p,
  entry,
  renewal,
  save,
}: {
  p: Provider;
  entry: PlanEntry;
  renewal: AiPlansView["renewals"][Provider];
  save: (c: Partial<PlanEntry>) => Promise<boolean>;
}) {
  const fmt = useFormat();
  const [plan, setPlan] = useState(entry.plan);
  const [limits, setLimits] = useState(entry.limits);
  const commit = async (c: Partial<PlanEntry>, undo: () => void) => {
    if (!(await save(c))) undo();
  };
  const when = !renewal
    ? "No renewal date set."
    : renewal.days < 0
      ? `Renewal date passed on ${fmt.day(renewal.date)}: update it, or choose how often it renews.`
      : renewal.days === 0
        ? "Renews today."
        : `Renews ${fmt.day(renewal.date)}, in ${renewal.days} day${renewal.days === 1 ? "" : "s"}.`;
  const soon = renewal !== null && renewal.days <= RENEWAL_SOON_DAYS;
  return (
    <div className="setting">
      <span>
        <b>{NAMES[p].name}</b>
        <small>
          {when} Limits are yours to note; Questline reads no billing and takes no payment.
        </small>
      </span>
      <span className="row" style={{ flexWrap: "wrap", gap: "0.5em" }}>
        <input
          type="text"
          aria-label={`${NAMES[p].name} plan`}
          placeholder={NAMES[p].hint}
          maxLength={PLAN_NAME_MAX}
          value={plan}
          onChange={(e) => setPlan(e.target.value)}
          onBlur={() => plan !== entry.plan && void commit({ plan }, () => setPlan(entry.plan))}
        />
        <input
          type="date"
          aria-label={`${NAMES[p].name} renewal date`}
          value={entry.renewsOn ?? ""}
          onChange={(e) => void save({ renewsOn: e.target.value || null })}
        />
        <select
          aria-label={`${NAMES[p].name} renews`}
          value={entry.cycle ?? ""}
          onChange={(e) => void save({ cycle: (e.target.value || null) as PlanEntry["cycle"] })}
        >
          <option value="">once</option>
          <option value="month">every month</option>
          <option value="year">every year</option>
        </select>
        <input
          type="text"
          aria-label={`${NAMES[p].name} limits`}
          placeholder="Limits: 5-hour window, weekly cap…"
          maxLength={PLAN_LIMITS_MAX}
          value={limits}
          onChange={(e) => setLimits(e.target.value)}
          onBlur={() =>
            limits !== entry.limits && void commit({ limits }, () => setLimits(entry.limits))
          }
        />
        {soon && <span className="tag warn">{renewal!.days < 0 ? "Passed" : "Soon"}</span>}
      </span>
    </div>
  );
}

/** AI subscriptions on /settings (4.4): the plans you pay for, their limits and renewal dates. */
export function AiPlansSettings({ initial }: { initial: AiPlansView }) {
  const [view, setView] = useState(initial);
  const [note, setNote] = useState("");
  const save = (p: Provider) => async (c: Partial<PlanEntry>) => {
    setNote("");
    const res = await fetch("/api/ai/plans", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [p]: c }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as Partial<AiPlansView> & { error?: string };
    if (!res?.ok || !json.plans) {
      setNote(json.error ?? "Could not save.");
      return false;
    }
    setView(json as AiPlansView);
    setNote("Saved.");
    return true;
  };
  return (
    <>
      {(["claude", "gemini"] as const).map((p) => (
        // Keyed on the saved entry, so a refused or rolled-over change resets the fields.
        <PlanRow
          key={`${p}:${JSON.stringify(view.plans[p])}`}
          p={p}
          entry={view.plans[p]}
          renewal={view.renewals[p]}
          save={save(p)}
        />
      ))}
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
