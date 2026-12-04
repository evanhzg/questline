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

http.listen(port, () => console.log(`Questline on http://localhost:${port}`));
