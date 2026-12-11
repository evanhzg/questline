"use client";

// The friends page (7.7): each friend with what they share, what you share with them (one tap per
// item), friend links, and blocks. Live: a friend coming online or sharing something redraws it.
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { FriendsView, FriendView } from "@/lib/friends";
import { openSocket } from "@/lib/socket";
import { ago, FriendFace, SharedWidget } from "./FriendCard";

async function call(url: string, method: string, body?: object) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  const out = (await res?.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  return res?.ok
    ? { ok: true as const, out }
    : { ok: false as const, error: out?.error ?? "Failed." };
}

function LinkButton({ label, url, what }: { label: string; url: string; what: string }) {
  const [link, setLink] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const make = async () => {
    const r = await call(url, "POST");
    if (!r.ok) return setNote(r.error);
    setLink(r.out.link as string);
    await navigator.clipboard?.writeText(r.out.link as string).catch(() => undefined);
    setNote(`Copied: ${what}`);
  };
  return (
    <span className="invite">
      {link ? (
        <input readOnly aria-label={label} value={link} onFocus={(e) => e.target.select()} />
      ) : (
        <button className="btn ghost" onClick={() => void make()}>
          {label}
        </button>
      )}
      {note && <small role="status">{note}</small>}
    </span>
  );
}

function FriendTile({
  f,
  shareable,
  onChange,
}: {
  f: FriendView;
  shareable: FriendsView["shareable"];
  onChange: (error?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const shared = new Set(f.yourShares);
  const toggle = async (scope: string) => {
    setBusy(true);
    const r = await call(`/api/friends/${f.id}/shares`, "PUT", { scope, on: !shared.has(scope) });
    setBusy(false);
    onChange(r.ok ? undefined : r.error);
  };
  const end = async (how: "remove" | "block") => {
    if (!confirm(how === "block" ? `Block ${f.name}?` : `Remove ${f.name} from your friends?`))
      return;
    const r =
      how === "block"
        ? await call(`/api/friends/${f.id}/block`, "POST")
        : await call(`/api/friends/${f.id}`, "DELETE");
    onChange(r.ok ? undefined : r.error);
  };
  const chips = shareable.filter((s) => !s.scope.startsWith("goal:"));
  const goals = shareable.filter((s) => s.scope.startsWith("goal:"));
  return (
    <li className="friend">
      <header>
        <FriendFace name={f.name} online={f.online} src={f.avatarUrl} />
        <a className="who" href={`/u/${f.handle}`}>
          <b>{f.name}</b>
          <small>
            {f.online
              ? "online"
              : f.lastSeen
                ? `seen ${ago(f.lastSeen).replace(/^now$/, "just now")}`
                : " "}
          </small>
        </a>
        <details className="more">
          <summary aria-label={`More for ${f.name}`}>⋯</summary>
          <div>
            <button className="btn ghost" onClick={() => void end("remove")}>
              Remove
            </button>
            <button className="btn ghost danger" onClick={() => void end("block")}>
              Block
            </button>
          </div>
        </details>
      </header>
      {f.theirCards.length > 0 ? (
        <div className="widgets">
          {f.theirCards.map((c) => (
            <SharedWidget key={c.scope} scope={c.scope} data={c.data} />
          ))}
        </div>
      ) : (
        <p className="empty quiet">Shares nothing with you yet.</p>
      )}
      <div className="you-share" aria-label={`What you share with ${f.name}`}>
        <span className="eyebrow">You share</span>
        <div className="chips">
          {chips.map((s) => (
            <button
              key={s.scope}
              className="chip"
              aria-pressed={shared.has(s.scope)}
              disabled={busy}
              onClick={() => void toggle(s.scope)}
            >
              {s.label}
            </button>
          ))}
          {goals
            .filter((g) => shared.has(g.scope))
            .map((g) => (
              <button
                key={g.scope}
                className="chip"
                aria-pressed
                disabled={busy}
                onClick={() => void toggle(g.scope)}
              >
                {g.label}
              </button>
            ))}
          {goals.some((g) => !shared.has(g.scope)) && (
            <select
              className="chip"
              aria-label="Share a quest"
              value=""
              disabled={busy}
              onChange={(e) => e.target.value && void toggle(e.target.value)}
            >
              <option value="">+ quest</option>
              {goals
                .filter((g) => !shared.has(g.scope))
                .map((g) => (
                  <option key={g.scope} value={g.scope}>
                    {g.label}
                  </option>
                ))}
            </select>
          )}
        </div>
      </div>
    </li>
  );
}

export function FriendsBoard({
  initial,
  socketToken,
  addCode,
  showOnline: initialShow,
}: {
  initial: FriendsView;
  socketToken: string;
  addCode?: string;
  showOnline: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [note, setNote] = useState("");
  const [showOnline, setShowOnline] = useState(initialShow);
  const [code, setCode] = useState(addCode);

  const refresh = useCallback(async () => {
    const r = await call("/api/friends", "GET");
    if (r.ok) setView(r.out as unknown as FriendsView);
  }, []);
  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const on = () => void refresh();
    socket.on("friends.changed", on);
    // Opening this page reads what friends shared: Home stops calling it news.
    void call("/api/friends/seen", "POST");
    return () => {
      socket.off("friends.changed", on);
      release();
    };
  }, [socketToken, refresh]);

  const changed = (error?: string) => {
    setNote(error ?? "");
    void refresh();
  };
  const accept = async () => {
    const r = await call("/api/friends/add", "POST", { code });
    setCode(undefined);
    router.replace("/friends");
    changed(r.ok ? undefined : r.error);
  };
  const toggleOnline = async () => {
    const r = await call("/api/prefs", "PUT", { showOnline: !showOnline });
    if (r.ok) setShowOnline(!showOnline);
  };
  const online = view.friends.filter((f) => f.online).length;

  return (
    <>
      <div className="friends-bar">
        <span className="mono">
          {view.friends.length} {view.friends.length === 1 ? "friend" : "friends"} · {online} online
        </span>
        <span className="row">
          <LinkButton
            label="Friend link"
            url="/api/friends/links"
            what="for someone already on Questline, once, 7 days."
          />
          <LinkButton
            label="Invite"
            url="/api/invites"
            what="for someone new: they join and become your friend."
          />
          <button
            className="switch"
            role="switch"
            aria-checked={showOnline}
            onClick={() => void toggleOnline()}
            title="Friends see a dot while you have Questline open"
          >
            <i /> Show me online
          </button>
        </span>
      </div>
      {code && (
        <div className="callout">
          <span>A friend sent you a link.</span>
          <button className="btn" onClick={() => void accept()}>
            Become friends
          </button>
        </div>
      )}
      {note && (
        <p className="note" role="status">
          {note}
        </p>
      )}
      {view.friends.length === 0 ? (
        <p className="empty">No friends yet. Send a friend link, or an invite to someone new.</p>
      ) : (
        <ul className="friend-grid">
          {view.friends.map((f) => (
            <FriendTile key={f.id} f={f} shareable={view.shareable} onChange={changed} />
          ))}
        </ul>
      )}
      {view.blocked.length > 0 && (
        <div className="blocked">
          <span className="eyebrow">Blocked</span>
          {view.blocked.map((b) => (
            <span key={b.id} className="chip">
              {b.name}
              <button
                className="link"
                onClick={async () =>
                  changed(
                    (await call(`/api/friends/blocked/${b.id}`, "DELETE")).ok
                      ? undefined
                      : "Failed.",
                  )
                }
              >
                Unblock
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
