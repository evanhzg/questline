"use client";

// Your profile (7.8): pick a friend, see exactly what they see of you.
import { useState } from "react";
import { SharedWidget } from "./FriendCard";

export function ProfilePreview({
  previews,
}: {
  previews: { id: string; name: string; cards: { scope: string; data: unknown }[] }[];
}) {
  const [pick, setPick] = useState(previews[0]?.id ?? "");
  const p = previews.find((x) => x.id === pick);
  if (!previews.length)
    return <p className="empty">No friends yet: members see your name, picture and handle.</p>;
  return (
    <>
      <div className="chips" role="tablist" aria-label="Seen by">
        {previews.map((x) => (
          <button
            key={x.id}
            role="tab"
            className="chip"
            aria-pressed={x.id === pick}
            aria-selected={x.id === pick}
            onClick={() => setPick(x.id)}
          >
            {x.name}
            <span className="mono">{x.cards.length}</span>
          </button>
        ))}
      </div>
      {p && p.cards.length ? (
        <div className="profile-cards">
          {p.cards.map((c) => (
            <SharedWidget key={c.scope} scope={c.scope} data={c.data} />
          ))}
        </div>
      ) : (
        <p className="empty">{p?.name} sees your name, picture and handle, nothing more.</p>
      )}
    </>
  );
}
