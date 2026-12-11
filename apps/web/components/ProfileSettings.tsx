"use client";

// Settings > Account, profile and linked accounts (7.8): your picture, name and handle, and the
// accounts Questline knows you by.
import { useState } from "react";
import type { MyProfile } from "@/lib/profile";
import { FriendFace } from "./FriendCard";

async function put(url: string, method: string, body?: object) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  const out = (await res?.json().catch(() => ({}))) as MyProfile & { error?: string };
  return res?.ok
    ? { ok: true as const, out }
    : { ok: false as const, error: out?.error ?? "Failed." };
}

export function ProfileSettings({
  initial,
  steamId,
  activisionName: initialActivision,
}: {
  initial: MyProfile;
  steamId: string;
  activisionName: string | null;
}) {
  const [me, setMe] = useState(initial);
  const [name, setName] = useState(initial.displayName);
  const [handle, setHandle] = useState(initial.handle);
  const [activision, setActivision] = useState(initialActivision ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (body: object, done: string) => {
    setBusy(true);
    const r = await put("/api/profile", "PUT", body);
    setBusy(false);
    if (!r.ok) return setNote(r.error);
    setMe(r.out);
    setName(r.out.displayName);
    setHandle(r.out.handle);
    setNote(done);
  };
  const steam = async () => {
    setBusy(true);
    const r = await put("/api/profile/steam", "POST");
    setBusy(false);
    if (!r.ok) return setNote(r.error);
    setMe(r.out);
    setName(r.out.displayName);
    setNote("Read from Steam.");
  };
  const nameChanged = name.trim() !== me.displayName;
  const handleChanged = handle.trim().replace(/^@/, "").toLowerCase() !== me.handle;

  return (
    <>
      <div className="section-head" id="profile">
        <h2>
          <em>Profile</em>
        </h2>
        <a href={`/u/${me.handle}`}>Your profile →</a>
      </div>
      <div className="setting profile-row">
        <FriendFace name={me.displayName} src={me.avatarUrl} />
        <span className="row">
          <input
            type="text"
            aria-label="Display name"
            maxLength={32}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="btn"
            disabled={busy || !nameChanged || !name.trim()}
            onClick={() => void save({ displayName: name }, "Name saved.")}
          >
            Save
          </button>
          {me.steamName && !me.followsSteam && (
            <button
              className="btn ghost"
              disabled={busy}
              onClick={() => void save({ useSteamName: true }, "Following your Steam name.")}
              title={`Back to ${me.steamName}, and follow Steam from now on`}
            >
              Use Steam name
            </button>
          )}
        </span>
      </div>
      <div className="setting">
        <span>
          <b>Handle</b>
          <small>Your profile&apos;s address: /u/{me.handle}</small>
        </span>
        <span className="row">
          <span className="handle-input">
            <i>@</i>
            <input
              type="text"
              aria-label="Handle"
              maxLength={21}
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
            />
          </span>
          <button
            className="btn"
            disabled={busy || !handleChanged}
            onClick={() => void save({ handle }, "Handle saved.")}
          >
            Save
          </button>
        </span>
      </div>
      {note && (
        <p className="note" role="status">
          {note}
        </p>
      )}
      <div className="section-head">
        <h2>
          <em>Linked accounts</em>
        </h2>
      </div>
      <div className="setting">
        <span>
          <b>Steam</b>
          <small>
            {me.steamName ?? "Signed in"} ·{" "}
            <a href={`https://steamcommunity.com/profiles/${steamId}`} rel="noreferrer">
              profile
            </a>
          </small>
        </span>
        <button className="btn ghost" disabled={busy} onClick={() => void steam()}>
          Refresh name and picture
        </button>
      </div>
      <div className="setting">
        <span>
          <b>Activision</b>
          <small>Your Activision ID, for COD.</small>
        </span>
        <span className="row">
          <input
            type="text"
            aria-label="Activision ID"
            placeholder="Name#1234567"
            maxLength={40}
            value={activision}
            onChange={(e) => setActivision(e.target.value)}
          />
          <button
            className="btn"
            disabled={busy || activision.trim() === (initialActivision ?? "")}
            onClick={() => void save({ activisionName: activision }, "Activision ID saved.")}
          >
            Save
          </button>
        </span>
      </div>
    </>
  );
}
