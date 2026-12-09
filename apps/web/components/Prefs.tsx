"use client";

import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { formatDay, formatMinutes, type Prefs } from "@questline/planner/prefs";
import { wallClock } from "@questline/planner/time";

const THEME_KEY = "ql-theme";
const Context = createContext<Prefs | null>(null);

/**
 * The account's preferences for every page under the shell (4.1). The theme is kept in this browser
 * too, so the first paint has it before the server's answer arrives; the account's choice wins.
 */
export function PrefsProvider({ prefs, children }: { prefs: Prefs; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    try {
      localStorage.setItem(THEME_KEY, prefs.theme);
    } catch {
      /* the cache just will not be kept */
    }
    window.dispatchEvent(new Event("ql-theme-changed"));
  }, [prefs.theme]);
  return <Context.Provider value={prefs}>{children}</Context.Provider>;
}

/** Times and dates in the account's clock and date order. */
export function useFormat() {
  const prefs = useContext(Context);
  const clockKind = prefs?.clock ?? "24h";
  const order = prefs?.dateOrder ?? "dmy";
  return useMemo(() => {
    const minutes = (m: number) => formatMinutes(m, clockKind);
    return {
      minutes,
      /** The wall-clock time of an instant in a time zone. */
      clock: (iso: string, tz: string) => {
        const w = wallClock(new Date(iso), tz);
        return minutes(w.hour * 60 + w.minute);
      },
      /** A calendar day, "2026-12-09". */
      day: (day: string) => formatDay(day, order),
      /** An instant as a date and a time, in the browser's zone. */
      stamp: (iso: string) => {
        const d = new Date(iso);
        const day = formatDay(
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
          order,
        );
        return `${day} ${minutes(d.getHours() * 60 + d.getMinutes())}`;
      },
      hour12: clockKind === "12h",
    };
  }, [clockKind, order]);
}
