"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CLOCKS,
  DATE_ORDERS,
  GAMES,
  LANGUAGES,
  START_PAGES,
  formatDay,
  formatMinutes,
  type GameKey,
  type Prefs,
} from "@questline/planner/prefs";
import type { PrefsView } from "@/lib/prefs";

const CLOCK_NAME = { "24h": "24-hour", "12h": "12-hour" } as const;
const ORDER_NAME = { dmy: "Day first", mdy: "Month first", ymd: "Year first" } as const;

const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

function Pick<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onPick: (v: T) => void;
}) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Start page, games shown, time zone and formats on /settings (4.1). Each change saves at once. */
export function PrefsSettings({ initial }: { initial: PrefsView }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [zoneText, setZoneText] = useState(initial.timezone ?? "");
  const [zones, setZones] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const { prefs } = view;

  useEffect(() => {
    try {
      setZones(Intl.supportedValuesOf("timeZone"));
    } catch {
      /* the list is only a help while typing */
    }
  }, []);

  const save = async (change: Partial<Prefs> & { timezone?: string | null }) => {
    setNote("");
    const res = await fetch("/api/prefs", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as Partial<PrefsView> & { error?: string };
    if (!res?.ok || !body.prefs) return setNote(body.error ?? "Could not save.");
    setView({ prefs: body.prefs, timezone: body.timezone ?? null });
    setZoneText(body.timezone ?? "");
    setNote("Saved.");
    // The menu, Home and every time on the page read these.
    router.refresh();
  };

  const toggleGame = (key: GameKey) =>
    void save({
      hiddenGames: prefs.hiddenGames.includes(key)
        ? prefs.hiddenGames.filter((g) => g !== key)
        : [...prefs.hiddenGames, key],
    });

  const here = browserZone();
  const sample = `${formatDay("2026-12-09", prefs.dateOrder)}, ${formatMinutes(15 * 60 + 30, prefs.clock)}`;
  return (
    <>
      <div className="setting">
        <span>
          <b>Start page</b>
          <small>Where Questline opens when you sign in or open it from your home screen.</small>
        </span>
        <select
          aria-label="Start page"
          value={prefs.startPage}
          onChange={(e) => void save({ startPage: e.target.value })}
        >
          {START_PAGES.map((p) => (
            <option
              key={p.href}
              value={p.href}
              disabled={GAMES.some((g) => g.href === p.href && prefs.hiddenGames.includes(g.key))}
            >
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="setting">
        <span>
          <b>Games shown</b>
          <small>
            A game you turn off leaves the menu and Home. Its page still opens by address.
          </small>
        </span>
        <div className="choices" role="group" aria-label="Games shown">
          {GAMES.map((g) => (
            <button
              key={g.key}
              type="button"
              aria-pressed={!prefs.hiddenGames.includes(g.key)}
              onClick={() => toggleGame(g.key)}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <span>
          <b>Time zone</b>
          <small>
            What the planner reads your day in
            {view.timezone ? "." : ", now the server's. Set yours."}
          </small>
        </span>
        <div className="row">
          <input
            list="zones"
            aria-label="Time zone"
            value={zoneText}
            placeholder="Europe/Paris"
            onChange={(e) => setZoneText(e.target.value)}
          />
          <datalist id="zones">
            {zones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <button
            type="button"
            className="btn ghost"
            disabled={!zoneText || zoneText === view.timezone}
            onClick={() => void save({ timezone: zoneText })}
          >
            Save zone
          </button>
          {here && here !== view.timezone && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => void save({ timezone: here })}
            >
              Use {here}
            </button>
          )}
        </div>
      </div>
      <div className="setting">
        <span>
          <b>Clock and dates</b>
          <small>For example {sample}.</small>
        </span>
        <div className="row">
          <Pick
            label="Clock"
            value={prefs.clock}
            options={CLOCKS.map((c) => [c, CLOCK_NAME[c]])}
            onPick={(clock) => void save({ clock })}
          />
          <Pick
            label="Date order"
            value={prefs.dateOrder}
            options={DATE_ORDERS.map((o) => [o, ORDER_NAME[o]])}
            onPick={(dateOrder) => void save({ dateOrder })}
          />
        </div>
      </div>
      <div className="setting">
        <span>
          <b>Language</b>
          <small>
            For the quest book and what the AI writes in game. English is the default; French uses
            the pack&apos;s own text and a translation for the rest.
          </small>
        </span>
        <div className="row">
          <Pick
            label="Language"
            value={prefs.language}
            options={LANGUAGES.map((l) => [l.key, l.label])}
            onPick={(language) => void save({ language })}
          />
        </div>
      </div>
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
