import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Db } from "@questline/db";
import { authenticate, challenge } from "./auth.js";
import { registerTools } from "./tools.js";

const MAX_BODY = 1024 * 1024;

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res
    .writeHead(status, { "content-type": "application/json", ...headers })
    .end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "null");
}

/**
 * Streamable HTTP at /mcp, stateless: each request gets its own server bound to the caller's account,
 * so there is no session to hijack and any number of processes can answer.
 */
export function createMcpListener(db: Db): RequestListener {
  return async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/healthz") return json(res, 200, { ok: true });
    if (path !== "/mcp") return json(res, 404, { error: "not found" });
    if (req.method !== "POST") return json(res, 405, { error: "use POST" }, { allow: "POST" });

    try {
      const auth = await authenticate(db, req);
      if (!auth.ok) {
        return json(
          res,
          auth.status,
          { error: auth.message },
          auth.status === 401 ? { "www-authenticate": challenge(auth.badToken) } : {},
        );
      }

      let body: unknown;
      try {
        body = await readJson(req);
      } catch {
        return json(res, 400, { error: "invalid JSON body" });
      }

      const server = new McpServer({ name: "questline", version: "0.6.0" });
      registerTools(server, db, auth.caller);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error("mcp error", err);
      if (!res.headersSent) json(res, 500, { error: "internal error" });
    }
  };
}
