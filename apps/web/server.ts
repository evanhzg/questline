import { createServer } from "node:http";
import next from "next";
import { createRealtime } from "@questline/realtime";
import { tokenAuthenticator } from "@questline/auth";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
const secret = process.env.SESSION_SECRET;
if (!secret) throw new Error("SESSION_SECRET is not set");

const app = next({ dev, port });
const handle = app.getRequestHandler();
await app.prepare();

const http = createServer((req, res) => void handle(req, res));
const { cardsAfter, presenceChanged } = await import("./lib/live-friends");
const realtime = createRealtime({
  httpServer: http,
  authenticate: tokenAuthenticator(secret),
  // Friends' presence (7.7): when a member's first screen opens or last one closes.
  onPresence: (accountId) =>
    void presenceChanged(publish, accountId).catch((e) => console.error("presence:", e)),
});
// Every live update also refreshes what the account shares with friends, once things settle.
const publish: typeof realtime.publish = (accountId, event, payload) => {
  realtime.publish(accountId, event, payload);
  cardsAfter(realtime.publish, accountId, event);
};
const g = globalThis as unknown as {
  __qlPublish: typeof realtime.publish;
  __qlPresence: { online(accountId: string): boolean };
};
g.__qlPublish = publish;
g.__qlPresence = { online: realtime.online };

// CS2 (6.1): each member's new matches, read on their own after each game.
const { db } = await import("./lib/db");
const { startCs2Poller } = await import("./lib/cs2/poller");
startCs2Poller(db, (accountId, added) => publish(accountId, "cs2.changed", { added }));

// Local only by default: nginx fronts the app in production. Set HOST=0.0.0.0 to expose it directly.
const host = process.env.HOST ?? "127.0.0.1";
http.listen(port, host, () => console.log(`Questline on http://${host}:${port}`));
