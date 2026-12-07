"use client";

import { connectRealtime, type RealtimeClient } from "@questline/realtime/client";

/** One live-update connection per page, shared by every component that listens. */
let shared: { token: string; socket: RealtimeClient; users: number } | null = null;

export function openSocket(token: string): { socket: RealtimeClient; release: () => void } {
  if (!shared || shared.token !== token) {
    shared?.socket.close();
    shared = { token, socket: connectRealtime(window.location.origin, token), users: 0 };
  }
  const entry = shared;
  entry.users++;
  let released = false;
  return {
    socket: entry.socket,
    release: () => {
      if (released) return;
      released = true;
      if (--entry.users === 0) {
        entry.socket.close();
        if (shared === entry) shared = null;
      }
    },
  };
}
