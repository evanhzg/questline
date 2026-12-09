"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormat } from "./Prefs";

interface Settings {
  leadMin: number;
  push: boolean;
  inApp: boolean;
  ntfy: { server: string; topic: string } | null;
}
interface State {
  settings: Settings;
  devices: number;
  vapidPublicKey: string | null;
}

const LEADS = [0, 5, 10, 15];

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** Notifications on /settings (3.5): the heads-up, the channels, this device, and the Test button. */
export function NotifySettings() {
  const { minutes } = useFormat();
  const [state, setState] = useState<State | null>(null);
  const [ntfyServer, setNtfyServer] = useState("https://ntfy.sh");
  const [ntfyTopic, setNtfyTopic] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/notify", { cache: "no-store" });
    if (!res.ok) return setNote("Could not load the notification settings.");
    const s = (await res.json()) as State;
    setState(s);
    if (s.settings.ntfy) {
      setNtfyServer(s.settings.ntfy.server);
      setNtfyTopic(s.settings.ntfy.topic);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const save = async (next: Settings) => {
    setNote("");
    const res = await fetch("/api/notify", json("PUT", next));
    const body = (await res.json()) as { settings?: Settings; error?: string };
    if (!res.ok || !body.settings) return setNote(body.error ?? "Could not save.");
    setState((s) => (s ? { ...s, settings: body.settings! } : s));
    setNote("Saved.");
  };

  const enablePush = async () => {
    if (!state?.vapidPublicKey)
      return setNote("Web Push is not set up on the server (VAPID keys).");
    if (!("serviceWorker" in navigator) || !("PushManager" in window))
      return setNote(
        "This browser has no Web Push. On iPhone, add Questline to the home screen first.",
      );
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted")
        return setNote("The browser blocked notifications for this site.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(state.vapidPublicKey),
        }));
      const res = await fetch(
        "/api/notify/subscribe",
        json("POST", { ...sub.toJSON(), label: navigator.userAgent.slice(0, 80) }),
      );
      setNote(res.ok ? "This device will get notifications." : "Could not save this device.");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const disablePush = async () => {
    const reg = await navigator.serviceWorker?.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/notify/subscribe", json("DELETE", { endpoint: sub.endpoint }));
      await sub.unsubscribe();
    }
    setNote("This device no longer gets notifications.");
    await load();
  };

  const test = async (clear: boolean) => {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/notify/test", { method: clear ? "DELETE" : "POST" });
      if (clear) return setNote(res.ok ? "Test quests removed." : "Could not remove them.");
      const body = (await res.json()) as {
        firstAt?: string;
        quests?: { title: string; goal: string }[];
      };
      if (!res.ok || !body.firstAt) return setNote("Could not add the test quests.");
      const first = new Date(body.firstAt);
      const at = minutes(first.getHours() * 60 + first.getMinutes());
      setNote(
        `Added ${body.quests!.length} test quests, the first at ${at}: ${body.quests!.map((q) => q.goal).join(" · ")}`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <p className="mono">{note || "Loading…"}</p>;
  const s = state.settings;
  return (
    <>
      <div className="setting">
        <span>
          <b>Heads-up</b>
          <small>A notice this long before each block, then one at its start with the goal.</small>
        </span>
        <span className="row">
          {LEADS.map((m) => (
            <button
              key={m}
              className={`btn ${s.leadMin === m ? "" : "ghost"}`}
              onClick={() => save({ ...s, leadMin: m })}
            >
              {m ? `${m} min` : "Start only"}
            </button>
          ))}
        </span>
      </div>
      <div className="setting">
        <span>
          <b>On this page</b>
          <small>A toast on any open Questline page.</small>
        </span>
        <button
          className={`btn ${s.inApp ? "" : "ghost"}`}
          onClick={() => save({ ...s, inApp: !s.inApp })}
        >
          {s.inApp ? "On" : "Off"}
        </button>
      </div>
      <div className="setting">
        <span>
          <b>Push</b>
          <small>
            {state.devices} device{state.devices === 1 ? "" : "s"} subscribed. Works with the tab
            closed.
          </small>
        </span>
        <span className="row">
          <button
            className={`btn ${s.push ? "" : "ghost"}`}
            onClick={() => save({ ...s, push: !s.push })}
          >
            {s.push ? "On" : "Off"}
          </button>
          <button className="btn ghost" disabled={busy} onClick={enablePush}>
            Use this device
          </button>
          <button className="btn ghost" onClick={disablePush}>
            Stop here
          </button>
        </span>
      </div>
      <div className="setting">
        <span>
          <b>ntfy</b>
          <small>The topic works like a password: pick a long one nobody can guess.</small>
        </span>
        <span className="row">
          <input
            value={ntfyServer}
            onChange={(e) => setNtfyServer(e.target.value)}
            aria-label="ntfy server"
          />
          <input
            value={ntfyTopic}
            onChange={(e) => setNtfyTopic(e.target.value)}
            placeholder="topic"
            aria-label="ntfy topic"
          />
          <button
            className="btn ghost"
            onClick={() =>
              save({ ...s, ntfy: ntfyTopic ? { server: ntfyServer, topic: ntfyTopic } : null })
            }
          >
            {ntfyTopic ? "Save" : "Turn off"}
          </button>
        </span>
      </div>
      <div className="setting">
        <span>
          <b>Try it</b>
          <small>
            Adds three random quests with goals, planned from a few minutes from now. The runner
            sends the notices, so it must be running.
          </small>
        </span>
        <span className="row">
          <button className="btn" disabled={busy} onClick={() => test(false)}>
            Add test quests
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => test(true)}>
            Remove them
          </button>
        </span>
      </div>
      {note && (
        <p className="mono" role="status">
          {note}
        </p>
      )}
    </>
  );
}
