"use client";

import { useState } from "react";

/** Makes an invite link for one friend, valid 7 days (7.5). The link shows once, to copy. */
export function InviteButton() {
  const [link, setLink] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const make = async () => {
    setNote("");
    const res = await fetch("/api/invites", { method: "POST" }).catch(() => null);
    const out = (await res?.json().catch(() => ({}))) as { link?: string; error?: string };
    if (!res?.ok || !out.link) return setNote(out.error ?? "Could not make a link.");
    setLink(out.link);
  };
  const copy = async () => {
    if (!link) return;
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    setNote("Copied. It works once, for 7 days.");
  };
  return (
    <span className="invite">
      {link ? (
        <>
          <input
            readOnly
            aria-label="Invite link"
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <button className="btn" onClick={() => void copy()}>
            Copy
          </button>
        </>
      ) : (
        <button className="btn" onClick={() => void make()}>
          Invite a friend
        </button>
      )}
      {note && <small role="status">{note}</small>}
    </span>
  );
}
