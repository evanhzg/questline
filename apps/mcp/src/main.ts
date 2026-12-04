import { createServer } from "node:http";
import { createDb } from "@questline/db";
import { createMcpListener } from "./server.js";

const port = Number(process.env.MCP_PORT ?? 3200);
// Bound to localhost by default: nginx fronts it, and tokens must never cross plain HTTP.
const host = process.env.MCP_HOST ?? "127.0.0.1";

createServer(createMcpListener(createDb())).listen(port, host, () => {
  console.log(`Questline MCP on http://${host}:${port}/mcp`);
});
