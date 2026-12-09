"use client";

import { useState } from "react";
import type { AccountView, DeviceView } from "@/lib/account";
import { useFormat } from "./Prefs";

// The same as LABEL_MAX in lib/account, which the browser cannot import.
const LABEL_MAX = 60;

const KIND: Record<DeviceView["kind"], string> = {
  DESKTOP_AGENT: "Desktop agent",
  MINECRAFT_MOD: "Minecraft mod",
  MINECRAFT_SERVER: "Minecraft server",
  CS2_PLUGIN: "CS2 plugin",
  AI_CLIENT: "AI client",
};

/** Devices and tokens, data export and data delete on /settings (4.5). */
export function AccountSettings({ initial }: { initial: AccountView }) {
  const fmt = useFormat();
  const [devices, setDevices] = useState(initial.devices);
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"DESKTOP_AGENT" | "MINECRAFT_SERVER">("DESKTOP_AGENT");
  const [fresh, setFresh] = useState<{ label: string; token: string } | null>(null);
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState("");
  const [open, setOpen] = useState(false);

  const call = async (url: string, method: string, body?: unknown) => {
    setNote("");
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res?.ok) {
      setNote((json.error as string | undefined) ?? "That did not work.");
      return null;
    }
    return json;
  };

  const add = async () => {
    const made = await call("/api/account/devices", "POST", { label, kind });
    if (!made) return;
    const { device, token } = made as unknown as { device: DeviceView; token: string };
    setDevices((d) => [...d, device]);
    setFresh({ label: device.label ?? "", token });
    setLabel("");
  };
  const revoke = async (d: DeviceView) => {
    const next = await call(`/api/account/devices/${encodeURIComponent(d.id)}`, "DELETE");
    if (!next) return;
    setDevices(next as unknown as DeviceView[]);
    setNote(`"${d.label ?? KIND[d.kind]}" can no longer post.`);
  };
  const wipe = async () => {
    if (!(await call("/api/account", "DELETE", { confirm }))) return;
    window.location.href = "/login";
  };

  return (
    <>
      <div className="section-head">
        <h2>
          <em>Devices and tokens</em>
        </h2>
      </div>
      <p className="meta">
        What can post to your account: desktop agents, the Minecraft mod and plugins. A token is
        shown once when it is made; only a fingerprint is kept. Revoke a device and its token stops
        working at once.
      </p>
      {devices.length === 0 && <p className="meta">No devices yet.</p>}
      {devices.map((d) => (
        <div className="setting" key={d.id}>
          <span>
            <b>{d.label ?? KIND[d.kind]}</b>
            <small>
              {KIND[d.kind]}; made {fmt.stamp(d.createdAt)};{" "}
              {d.lastSeen ? `last seen ${fmt.stamp(d.lastSeen)}` : "never seen"}.
            </small>
          </span>
          <button type="button" className="btn ghost" onClick={() => void revoke(d)}>
            Revoke
          </button>
        </div>
      ))}
      <div className="setting">
        <span>
          <b>New device token</b>
          <small>
            Name the PC or server it will run on. A Minecraft server token is for the save watcher.
          </small>
        </span>
        <span className="row">
          <select
            aria-label="Kind of device"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="DESKTOP_AGENT">Desktop agent</option>
            <option value="MINECRAFT_SERVER">Minecraft server</option>
          </select>
          <input
            type="text"
            aria-label="Device name"
            placeholder="Gaming PC"
            maxLength={LABEL_MAX}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <button type="button" className="btn" disabled={!label.trim()} onClick={() => void add()}>
            Make token
          </button>
        </span>
      </div>
      {fresh && (
        <div className="setting" role="status">
          <span>
            <b>Token for &quot;{fresh.label}&quot;</b>
            <small>
              Shown once: copy it now and keep it as a secret. <code>{fresh.token}</code>
            </small>
          </span>
          <button type="button" className="btn ghost" onClick={() => setFresh(null)}>
            Done
          </button>
        </div>
      )}

      <div className="section-head">
        <h2>
          <em>Your data</em>
        </h2>
      </div>
      <div className="setting">
        <span>
          <b>Export</b>
          <small>
            Everything Questline holds for you, as one JSON file. Tokens, keys and the addresses of
            your calendars are left out.
          </small>
        </span>
        <a className="btn ghost" href="/api/account/export" download>
          Export
        </a>
      </div>
      <div className="setting">
        <span>
          <b>Delete</b>
          <small>
            Deletes your account and everything in it: tasks, plans, progress, readings, AI history,
            devices and settings. You are signed out. It cannot be undone; export first.
          </small>
        </span>
        <button type="button" className="btn ghost" onClick={() => setOpen((o) => !o)}>
          {open ? "Keep my data" : "Delete…"}
        </button>
      </div>
      {open && (
        <div className="setting">
          <span>
            <b>Type your display name to confirm</b>
            <small>
              It is <code>{initial.displayName}</code>.
            </small>
          </span>
          <span className="row">
            <input
              type="text"
              aria-label="Display name"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={confirm.trim() !== initial.displayName}
              onClick={() => void wipe()}
            >
              Delete everything
            </button>
          </span>
        </div>
      )}
      {note && (
        <p className="meta" role="status">
          {note}
        </p>
      )}
    </>
  );
}
