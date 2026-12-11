"use client";

// How far the quest book's translation is (5.5.1). The AI adds texts while the page is open, so the panel
// asks again every few seconds, only while the tab is visible, and stops when the work is done.
import { useEffect, useState } from "react";
import type { TranslationKind, TranslationStatus } from "@/lib/atmons-text";

const POLL_MS = 5000;
const KIND: Record<"en" | "fr", Record<TranslationKind, string>> = {
  en: {
    titles: "Titles",
    subtitles: "Subtitles",
    descriptions: "Descriptions",
    walkthrough: "Walkthrough notes",
  },
  fr: {
    titles: "Titres",
    subtitles: "Sous-titres",
    descriptions: "Descriptions",
    walkthrough: "Notes du guide",
  },
};

const pct = (done: number, total: number) => (total ? Math.floor((done / total) * 100) : 0);

function eta(min: number | null, fr: boolean) {
  if (min === null) return "";
  if (fr)
    return min < 90
      ? `, environ ${min} min restantes`
      : `, environ ${Math.round(min / 60)} h restantes`;
  return min < 90 ? `, about ${min} min left` : `, about ${Math.round(min / 60)} h left`;
}

export function TranslationProgress({
  initial,
  lang = "en",
  packKey = "atmons",
}: {
  initial: TranslationStatus;
  lang?: "en" | "fr";
  packKey?: string;
}) {
  const [s, setS] = useState(initial);
  const [open, setOpen] = useState(false);
  const finished = s.total - s.done - s.failed <= 0;
  const fr = lang === "fr";
  const locale = fr ? "fr-FR" : "en";
  const packQs = packKey !== "atmons" ? `&pack=${encodeURIComponent(packKey)}` : "";

  useEffect(() => {
    if (finished) return;
    let stop = false;
    const look = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/api/atmons/translation?lang=${s.lang}${packQs}`, {
          cache: "no-store",
        });
        if (r.ok && !stop) setS((await r.json()) as TranslationStatus);
      } catch {
        // The next look tries again.
      }
    };
    const t = setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [finished, s.lang, packQs]);

  const p = pct(s.done, s.total);
  return (
    <section
      className="translation"
      aria-label={fr ? "Avancement de la traduction" : "Translation progress"}
    >
      <button
        type="button"
        className="translation-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <b>Français</b>
        <span className="mono">
          {s.done.toLocaleString(locale)} / {s.total.toLocaleString(locale)} · {p}%
        </span>
        <span className="meta">
          {finished
            ? fr
              ? "terminé"
              : "done"
            : s.perMinute > 0
              ? fr
                ? `${s.perMinute} textes/min${eta(s.etaMinutes, true)}`
                : `${s.perMinute} texts a minute${eta(s.etaMinutes, false)}`
              : s.active
                ? fr
                  ? "en cours…"
                  : "working…"
                : fr
                  ? "en attente de l'IA"
                  : "waiting for the AI"}
        </span>
      </button>
      <div
        className="meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p}
      >
        <b style={{ width: `${p}%`, transition: "width 0.6s ease" }} />
      </div>
      {open && (
        <ul className="translation-kinds">
          {s.kinds.map((k) => (
            <li key={k.kind}>
              <span>{KIND[lang][k.kind]}</span>
              <div className="meter amber">
                <b style={{ width: `${pct(k.done, k.total)}%`, transition: "width 0.6s ease" }} />
              </div>
              <span className="mono">
                {k.done.toLocaleString(locale)} / {k.total.toLocaleString(locale)}
              </span>
            </li>
          ))}
          {s.failed > 0 && (
            <li className="meta">
              {fr
                ? `${s.failed} textes restent en anglais (l'IA n'a pas conservé le formatage).`
                : `${s.failed} texts stay in English (the AI broke the formatting).`}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
