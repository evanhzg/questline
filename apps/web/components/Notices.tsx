"use client";

import { useEffect, useRef, useState } from "react";
import { noticeHref } from "@questline/planner/notify";

interface Notice {
  id: string;
  kind: string;
  title: string;
  body: string;
}

/**
 * In-app block notifications (3.5): the runner records each notice, and every signed-in page looks
 * for new ones every 20 seconds while it is visible, shows them as toasts, and marks them seen so
 * another open page does not repeat them.
 */
export function Notices() {
  const [shown, setShown] = useState<Notice[]>([]);
  const known = useRef(new Set<string>());

  useEffect(() => {
    let stop = false;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/notices", { cache: "no-store" });
        if (!res.ok) return;
        const { notices } = (await res.json()) as { notices: Notice[] };
        const fresh = notices.filter((n) => !known.current.has(n.id));
        if (stop || !fresh.length) return;
        fresh.forEach((n) => known.current.add(n.id));
        setShown((s) => [...s, ...fresh]);
        await fetch("/api/notices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: fresh.map((n) => n.id) }),
        });
      } catch {
        // Offline: look again next time.
      }
    };
    void look();
    const timer = setInterval(look, 20_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      stop = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  if (!shown.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {shown.map((n) => (
        <div className="toast" key={n.id}>
          <span>
            <b>{n.title}</b>
            <small>{n.body}</small>
            <a href={noticeHref(n.kind)}>
              {n.kind === "end" ? "Check in" : n.kind === "digest" ? "See changes" : "Open Now"}
            </a>
          </span>
          <button
            className="quiet"
            aria-label="Dismiss"
            onClick={() => setShown((s) => s.filter((x) => x.id !== n.id))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
