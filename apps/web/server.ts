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
const realtime = createRealtime({ httpServer: http, authenticate: tokenAuthenticator(secret) });
(globalThis as unknown as { __qlPublish: typeof realtime.publish }).__qlPublish = realtime.publish;

// Local only by default: nginx fronts the app in production. Set HOST=0.0.0.0 to expose it directly.
const host = process.env.HOST ?? "127.0.0.1";
http.listen(port, host, () => console.log(`Questline on http://${host}:${port}`));
