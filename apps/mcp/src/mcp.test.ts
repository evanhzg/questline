import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createDb, type Db } from "@questline/db";
import { hashToken, newToken } from "./auth";
import { createMcpListener } from "./server";
import { MAX_AI_COMMENTS_PER_HOUR, MAX_PENDING_PROPOSALS, MAX_TASKS_PER_PROPOSAL } from "./tools";

// These need a migrated Postgres: DATABASE_URL=... pnpm --filter @questline/mcp test
describe.skipIf(!process.env.DATABASE_URL)("MCP server against Postgres", () => {
  let db: Db; // the app's connection
  let admin: Db; // the owner's, for fixtures and checks
  let server: Server;
  let url: string;
  const tag = `mcp-${Date.now()}`;
  const ids = { a: "", b: "", runA: "", taskA: "", taskB: "" };
  const tokens = { a: newToken(), b: newToken(), desktop: newToken() };

  const connect = async (token: string, run?: string) => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: {
          headers: { authorization: `Bearer ${token}`, ...(run && { "x-questline-run": run }) },
        },
      }),
    );
    return client;
  };
  const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
    const r = (await c.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const text = r.content[0]!.text;
    return { error: !!r.isError, text, data: r.isError ? null : JSON.parse(text) };
  };
  const post = (headers: Record<string, string> = {}) =>
    fetch(`${url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  beforeAll(async () => {
    db = createDb();
    admin = createDb(process.env.DATABASE_URL);
    const a = await admin.account.create({ data: { steamId: `${tag}-a`, displayName: "A" } });
    const b = await admin.account.create({ data: { steamId: `${tag}-b`, displayName: "B" } });
    ids.a = a.id;
    ids.b = b.id;
    for (const [accountId, token, kind] of [
      [a.id, tokens.a, "AI_CLIENT"],
      [b.id, tokens.b, "AI_CLIENT"],
      [a.id, tokens.desktop, "DESKTOP_AGENT"],
    ] as const) {
      await admin.device.create({ data: { accountId, kind, tokenHash: hashToken(token) } });
    }
    ids.taskA = (await admin.task.create({ data: { accountId: a.id, title: "Mirage smokes" } })).id;
    ids.taskB = (await admin.task.create({ data: { accountId: b.id, title: "Secret B task" } })).id;
    ids.runA = (
      await admin.aiRun.create({
        data: {
          accountId: a.id,
          job: "test",
          trigger: "user",
          provider: "none",
          model: "none",
          effort: "none",
          outcome: "OK",
        },
      })
    ).id;
    server = createServer(createMcpListener(db));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    if (db) {
      const accountId = { in: [ids.a, ids.b] };
      await admin.comment.deleteMany({ where: { accountId } });
      await admin.proposal.deleteMany({ where: { accountId } });
      await admin.aiRun.deleteMany({ where: { accountId } });
      await admin.task.deleteMany({ where: { accountId } });
      await admin.device.deleteMany({ where: { accountId } });
      await admin.account.deleteMany({ where: { id: accountId } });
      await db.$disconnect();
      await admin.$disconnect();
    }
  });

  it("answers the health check and only accepts POST on /mcp", async () => {
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
    const get = await fetch(`${url}/mcp`);
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("refuses missing, unknown and non-AI tokens", async () => {
    const none = await post();
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain("Bearer");
    expect((await post({ authorization: "Bearer qlt_nope" })).status).toBe(401);
    expect((await post({ authorization: `Bearer ${tokens.desktop}` })).status).toBe(401);
  });

  it("lists the tools", async () => {
    const c = await connect(tokens.a);
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "comment",
        "get_history",
        "get_profile",
        "get_progress",
        "list_tasks",
        "propose_tasks",
      ].sort(),
    );
    await c.close();
  });

  it("only shows and touches the caller's own account", async () => {
    const c = await connect(tokens.a);
    const list = await call(c, "list_tasks");
    expect(list.data.map((t: { title: string }) => t.title)).toEqual(["Mirage smokes"]);
    expect((await call(c, "comment", { taskId: ids.taskB, body: "hi" })).error).toBe(true);
    expect(await admin.comment.count({ where: { taskId: ids.taskB } })).toBe(0);
    expect(JSON.stringify((await call(c, "get_history", { taskId: ids.taskB })).data)).toBe("[]");
    expect((await call(c, "get_profile")).data.displayName).toBe("A");
    await c.close();
  });

  it("writes comments as the AI", async () => {
    const c = await connect(tokens.a, ids.runA);
    expect(
      (await call(c, "comment", { taskId: ids.taskA, body: "Try the B site first." })).error,
    ).toBe(false);
    const saved = await admin.comment.findFirstOrThrow({ where: { taskId: ids.taskA } });
    expect(saved.author).toBe("AI");
    expect(saved.aiRunId).toBe(ids.runA);
    await c.close();
  });

  it("caps AI comments per hour", async () => {
    const c = await connect(tokens.a, ids.runA);
    const already = await admin.comment.count({ where: { accountId: ids.a, author: "AI" } });
    await admin.comment.createMany({
      data: Array.from({ length: MAX_AI_COMMENTS_PER_HOUR - already }, () => ({
        accountId: ids.a,
        taskId: ids.taskA,
        author: "AI" as const,
        body: "filler",
      })),
    });
    const r = await call(c, "comment", { taskId: ids.taskA, body: "One more." });
    expect(r.error).toBe(true);
    expect(await admin.comment.count({ where: { accountId: ids.a, author: "AI" } })).toBe(
      MAX_AI_COMMENTS_PER_HOUR,
    );
    await c.close();
  });

  it("proposes tasks without creating them, and skips duplicates", async () => {
    const c = await connect(tokens.a, ids.runA);
    const r = await call(c, "propose_tasks", {
      reason: "Warm-up before the ranked session",
      tasks: [{ title: "Aim routine, 15 min" }, { title: "mirage smokes" }],
    });
    expect(r.data).toMatchObject({ created: true, tasks: 1, skipped: 1, status: "PENDING" });
    const p = await admin.proposal.findFirstOrThrow({ where: { accountId: ids.a } });
    expect(p.status).toBe("PENDING");
    expect(p.autonomy).toBe(0);
    expect(p.aiRunId).toBe(ids.runA);
    expect(await admin.task.count({ where: { accountId: ids.a } })).toBe(1);
    const dup = await call(c, "propose_tasks", {
      reason: "again",
      tasks: [{ title: "Mirage smokes" }],
    });
    expect(dup.data.created).toBe(false);
    await c.close();
  });

  it("rejects oversized proposals", async () => {
    const c = await connect(tokens.a);
    const tooMany = Array.from({ length: MAX_TASKS_PER_PROPOSAL + 1 }, (_, i) => ({
      title: `t${i}`,
    }));
    const r = await c.callTool({
      name: "propose_tasks",
      arguments: { reason: "x", tasks: tooMany },
    });
    expect(r.isError).toBe(true);
    await c.close();
  });

  it("stops proposing when too many wait for review", async () => {
    const c = await connect(tokens.a);
    for (let i = 1; i < MAX_PENDING_PROPOSALS; i++) {
      expect(
        (await call(c, "propose_tasks", { reason: "r", tasks: [{ title: `Extra ${i}` }] })).error,
      ).toBe(false);
    }
    const over = await call(c, "propose_tasks", {
      reason: "r",
      tasks: [{ title: "One too many" }],
    });
    expect(over.error).toBe(true);
    expect(over.text).toContain("waiting for review");
    await c.close();
  });

  it("rejects a run id that is not this account's", async () => {
    expect(
      (await post({ authorization: `Bearer ${tokens.b}`, "x-questline-run": ids.runA })).status,
    ).toBe(400);
  });
});
