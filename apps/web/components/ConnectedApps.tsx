"use client";

import { useState } from "react";

export interface Connection {
  id: string;
  clientName: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/**
 * Apps connected with OAuth, such as Questline's connector in the Claude app (7.6), each with
 * Disconnect. Add one in the app itself, with the address shown here.
 */
export function ConnectedApps({ initial, mcpUrl }: { initial: Connection[]; mcpUrl: string }) {
  const [apps, setApps] = useState(initial);
  const drop = async (id: string) => {
    const res = await fetch(`/api/connections/${id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) setApps((a) => a.filter((x) => x.id !== id));
  };
  return (
    <>
      <div className="section-head">
        <h2>
          <em>Connected apps</em>
        </h2>
      </div>
      <p className="meta">
        Add Questline to the Claude app under Customize, Connectors, with <code>{mcpUrl}</code>.
      </p>
      {apps.map((a) => (
        <div className="setting" key={a.id}>
          <span>
            <b>{a.clientName}</b>
            <small>
              {a.scope === "questline:read" ? "Reads" : "Reads and suggests changes"}; since{" "}
              {day(a.createdAt)}
              {a.lastUsedAt && `; last used ${day(a.lastUsedAt)}`}.
            </small>
          </span>
          <button type="button" className="btn ghost" onClick={() => void drop(a.id)}>
            Disconnect
          </button>
        </div>
      ))}
    </>
  );
}
