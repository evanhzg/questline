"use client";

import { useEffect, useState } from "react";

type Theme = "light" | "navy";
const KEY = "ql-theme";

/** Light or navy. Follows the system until you choose; your choice is kept in this browser. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const read = () => (document.documentElement.dataset.theme === "navy" ? "navy" : "light");
    setTheme(read());
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => {
      try {
        if (localStorage.getItem(KEY)) return;
      } catch {
        /* storage blocked: keep following the system */
      }
      document.documentElement.dataset.theme = media.matches ? "navy" : "light";
      setTheme(read());
    };
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, []);

  const choose = () => {
    const next: Theme = theme === "navy" ? "light" : "navy";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* the choice just will not be remembered */
    }
    setTheme(next);
  };

  const navy = theme === "navy";
  return (
    <button
      type="button"
      className={`theme ${className}`.trim()}
      onClick={choose}
      aria-pressed={navy}
      aria-label="Navy theme"
      title={navy ? "Switch to the light theme" : "Switch to the navy theme"}
    >
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 3 A7 7 0 0 1 10 17 Z" fill="currentColor" />
      </svg>
      <span className="theme-label">{navy ? "Navy" : "Light"}</span>
    </button>
  );
}
