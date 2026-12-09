"use client";

import { useEffect, useState } from "react";

type Theme = "moss" | "parchment";
const KEY = "ql-theme";
const CHANGED = "ql-theme-changed";
const NAME: Record<Theme, string> = { moss: "Moss", parchment: "Parchment" };

const read = (): Theme =>
  document.documentElement.dataset.theme === "parchment" ? "parchment" : "moss";

/** Moss or parchment. Moss until you choose; your choice is kept on your account. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("moss");

  useEffect(() => {
    const sync = () => setTheme(read());
    sync();
    // The Settings page has a second toggle beside the rail's.
    window.addEventListener(CHANGED, sync);
    return () => window.removeEventListener(CHANGED, sync);
  }, []);

  const choose = () => {
    const next: Theme = theme === "moss" ? "parchment" : "moss";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* the choice just will not be remembered */
    }
    window.dispatchEvent(new Event(CHANGED));
    // Kept on the account too, so your other devices follow.
    void fetch("/api/prefs", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: next }),
    }).catch(() => undefined);
  };

  const parchment = theme === "parchment";
  return (
    <button
      type="button"
      className={`theme ${className}`.trim()}
      onClick={choose}
      aria-pressed={parchment}
      aria-label="Parchment theme"
      title={`Switch to the ${parchment ? "moss" : "parchment"} theme`}
    >
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 3 A7 7 0 0 1 10 17 Z" fill="currentColor" />
      </svg>
      <span>{NAME[theme]}</span>
    </button>
  );
}
