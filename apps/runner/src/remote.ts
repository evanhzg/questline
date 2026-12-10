/**
 * The runner and the AI executor talk over a Unix socket that only the two service users can open
 * (/run/questline-ai, group questline-ai). One request per run: POST /run with an ExecRequest, answered
 * with the ProviderResult. GET /info says whether agy is set up. If the runner goes away mid-run, the
 * executor stops the AI process.
 */
import { chmod, rm } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import type { ExecRequest, Executor } from "./exec";
import type { ProviderResult } from "./provider";

export interface ExecutorInfo {
  gemini: boolean;
}

const MAX_BODY = 2_000_000;

/**
 * Runs the executor takes at once: up to four translation lanes (worker.ts, MAX_LANE_RUNS) and one
 * other job, which is all the runner ever sends. Each run has its own request and its own abort.
 */
export const MAX_RUNS = 5;

function readBody(req: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => {
      body += c;
      if (body.length > MAX_BODY) reject(new Error("request too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

/** Serves `executor` on a Unix socket readable and writable by the owner and the group only. */
export async function serveExecutor(
  socketPath: string,
  executor: Executor,
  info: ExecutorInfo,
  log: (msg: string) => void = () => {},
): Promise<Server> {
  let running = 0;
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === "GET" && req.url === "/info") return send(200, info);
      if (req.method !== "POST" || req.url !== "/run") return send(404, { error: "not found" });
      // The runner's translation lanes and one other job at most; anything past that is refused.
      if (running >= MAX_RUNS) {
        return send(409, { error: `the executor is already running ${running} jobs` });
      }
      running++;
      const ac = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) ac.abort();
      });
      try {
        const job = JSON.parse(await readBody(req)) as ExecRequest;
        log(`${job.runId}: ${job.provider} ${job.model ?? "default"} ${job.effort}`);
        const result = await executor(job, ac.signal);
        log(`${job.runId}: ${result.ok ? "ok" : `failed: ${result.error?.slice(0, 300)}`}`);
        send(200, result);
      } finally {
        running--;
      }
    } catch (err) {
      send(400, { error: err instanceof Error ? err.message : String(err) });
    }
  });
  // A run can take many minutes.
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
  await rm(socketPath, { force: true });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  await chmod(socketPath, 0o660);
  return server;
}

function call<T>(socketPath: string, method: string, path: string, body?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      method,
      path,
      headers: { "content-type": "application/json" },
    });
    req.on("response", async (res) => {
      try {
        const text = await readBody(res);
        const json = JSON.parse(text);
        if (res.statusCode !== 200)
          reject(new Error(`AI executor: ${json.error ?? res.statusCode}`));
        else resolve(json as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", (err) =>
      reject(new Error(`AI executor unreachable at ${socketPath}: ${err.message}`)),
    );
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const DATES = ["fiveHourResetsAt", "weekResetsAt", "rejectedUntil"] as const;

/** The executor at `socketPath`, for the worker. */
export function remoteExecutor(socketPath: string): Executor {
  return async (req) => {
    const r = await call<ProviderResult>(socketPath, "POST", "/run", req);
    // Dates arrive as text.
    if (r.limits) {
      const limits = r.limits as unknown as Record<string, string | null>;
      for (const k of DATES) if (limits[k]) (r.limits as any)[k] = new Date(limits[k]!);
    }
    return r;
  };
}

export const executorInfo = (socketPath: string) => call<ExecutorInfo>(socketPath, "GET", "/info");
