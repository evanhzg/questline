import type { Server as HttpServer } from "node:http";
import { Server, type ServerOptions } from "socket.io";
import {
  accountRoom,
  type ClientToServerEvents,
  type EventName,
  type EventPayload,
  type ServerToClientEvents,
  type SocketData,
} from "./events.js";

export interface RealtimeOptions {
  /** Turns the handshake token into an account id, or null to refuse the connection. */
  authenticate: (token: string) => Promise<{ accountId: string } | null>;
  /** Attach to an existing HTTP server; omit to listen later with `io.listen(port)`. */
  httpServer?: HttpServer;
  /** Allowed browser origins. Empty means same-origin only. */
  origins?: string[];
  /** For several processes: a Socket.IO adapter, such as the Redis one. */
  adapter?: ServerOptions["adapter"];
  /**
   * Called when an account's first screen connects to this process (online) and when its last one
   * leaves (offline), for friends' presence (7.7).
   */
  onPresence?: (accountId: string, online: boolean) => void;
}

export interface Realtime {
  io: Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
  /** Sends an event to every open screen of one account, and to nobody else. */
  publish: <E extends EventName>(accountId: string, event: E, payload: EventPayload<E>) => void;
  /** Whether the account has a screen connected to this process now. */
  online: (accountId: string) => boolean;
  close: () => Promise<void>;
}

export function createRealtime(options: RealtimeOptions): Realtime {
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    SocketData
  >(options.httpServer, {
    cors: options.origins?.length ? { origin: options.origins } : undefined,
    adapter: options.adapter,
    serveClient: false,
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || token.length === 0) return next(new Error("unauthorized"));
    try {
      const who = await options.authenticate(token);
      if (!who) return next(new Error("unauthorized"));
      socket.data.accountId = who.accountId;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  const screens = new Map<string, number>();
  io.on("connection", (socket) => {
    const id = socket.data.accountId;
    // The only room a socket can be in is its own account's; clients cannot join others.
    void socket.join(accountRoom(id));
    const n = (screens.get(id) ?? 0) + 1;
    screens.set(id, n);
    if (n === 1) options.onPresence?.(id, true);
    socket.on("disconnect", () => {
      const left = (screens.get(id) ?? 1) - 1;
      if (left > 0) return void screens.set(id, left);
      screens.delete(id);
      options.onPresence?.(id, false);
    });
  });

  return {
    io,
    publish: (accountId, event, payload) => {
      // The mapped-tuple typing of emit does not narrow through a generic event name.
      (
        io.to(accountRoom(accountId)) as unknown as { emit: (e: string, p: unknown) => boolean }
      ).emit(event, payload);
    },
    online: (accountId) => screens.has(accountId),
    close: () => new Promise<void>((resolve) => void io.close(() => resolve())),
  };
}
