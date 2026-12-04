import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "./events.js";

export type RealtimeClient = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Connects a screen, the overlay or the Minecraft HUD bridge to the gateway. */
export function connectRealtime(url: string, token: string): RealtimeClient {
  return io(url, { auth: { token }, transports: ["websocket"], reconnectionDelayMax: 10_000 });
}
