import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createDb, type Db } from "@questline/db";
import { hashToken, newToken, resourceUrl } from "./auth";
import { createMcpListener } from "./server";
import { MAX_GOAL_SETS_PER_DAY } from "@questline/planner/goals";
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
      await admin.revision.deleteMany({ where: { accountId } });
      await admin.dayPlan.deleteMany({ where: { accountId } });
      await admin.proposal.deleteMany({ where: { accountId } });
      await admin.aiRun.deleteMany({ where: { accountId } });
      await admin.task.deleteMany({ where: { accountId } });
      await admin.device.deleteMany({ where: { accountId } });
      await admin.oAuthGrant.deleteMany({ where: { accountId } });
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
        "propose_changes",
        "propose_tasks",
        "get_schedule",
        "set_block_goals",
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
    // A new task is not low-risk: at the planner's default level (L2) it waits, as a suggestion (L1).
    expect(p.status).toBe("PENDING");
    expect(p.autonomy).toBe(1);
    expect(p.area).toBe("planner");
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

  it("reads a day's schedule and applies block goals through the validator", async () => {
    await admin.account.update({ where: { id: ids.a }, data: { timezone: "Europe/Paris" } });
    const day = "2030-01-15";
    const planA = await admin.dayPlan.create({ data: { accountId: ids.a, day: new Date(day) } });
    const planB = await admin.dayPlan.create({ data: { accountId: ids.b, day: new Date(day) } });
    const block = (dayPlanId: string, taskId: string | null, from: string, to: string) =>
      admin.block.create({
        data: {
          dayPlanId,
          taskId,
          kind: taskId ? "CS2" : "Work",
          goal: taskId ? "Mirage smokes" : null,
          startsAt: new Date(from),
          endsAt: new Date(to),
        },
      });
    const work = await block(planA.id, null, "2030-01-15T08:00:00Z", "2030-01-15T16:00:00Z");
    const play = await block(planA.id, ids.taskA, "2030-01-15T18:30:00Z", "2030-01-15T20:00:00Z");
    const theirs = await block(planB.id, ids.taskB, "2030-01-15T18:30:00Z", "2030-01-15T19:00:00Z");

    const c = await connect(tokens.a, ids.runA);
    const sched = await call(c, "get_schedule", { day });
    expect(sched.data.timezone).toBe("Europe/Paris");
    expect(
      sched.data.blocks.map((b: { blockId: string; start: string; end: string }) => [
        b.blockId,
        b.start,
        b.end,
      ]),
    ).toEqual([
      [work.id, "09:00", "17:00"],
      [play.id, "19:30", "21:00"],
    ]);
    expect(sched.data.blocks[1].task.title).toBe("Mirage smokes");
    expect(sched.text).not.toContain("Secret B task");

    const goal = {
      goal: "The 3 A-site smokes from T spawn, 10 in a row each",
      successCriterion: "Each smoke lands 10 times in a row",
      checkIn: "How many of the 3 smokes reached 10 in a row?",
    };
    const r = await call(c, "set_block_goals", {
      reason: "Tonight's goals",
      goals: [
        { blockId: play.id, ...goal },
        { blockId: play.id, ...goal },
        { blockId: work.id, ...goal },
        { blockId: theirs.id, ...goal },
      ],
    });
    expect(r.data.applied).toBe(1);
    expect(r.data.refused.map((x: { why: string }) => x.why)).toEqual([
      "this block is in the list twice",
      "work blocks take no goal",
      "no block with that id",
    ]);
    expect(await admin.block.findUnique({ where: { id: play.id } })).toMatchObject(goal);
    expect((await admin.block.findUnique({ where: { id: theirs.id } }))!.goal).toBe(
      "Mirage smokes",
    );
    const proposal = await admin.proposal.findUniqueOrThrow({ where: { id: r.data.proposalId } });
    expect(proposal).toMatchObject({ status: "APPLIED", autonomy: 2, aiRunId: ids.runA });
    expect((await admin.dayPlan.findUnique({ where: { id: planA.id } }))!.aiRunId).toBe(ids.runA);

    // The change budget: a few goal sets a day, whoever writes them.
    for (let i = 1; i < MAX_GOAL_SETS_PER_DAY; i++) {
      expect(
        (
          await call(c, "set_block_goals", {
            reason: "again",
            goals: [{ blockId: play.id, ...goal }],
          })
        ).error,
      ).toBe(false);
    }
    const over = await call(c, "set_block_goals", {
      reason: "again",
      goals: [{ blockId: play.id, ...goal }],
    });
    expect(over.error).toBe(true);
    expect(over.text).toContain("Do not set goals again");
    await c.close();
  });

  it("rejects a run id that is not this account's", async () => {
    expect(
      (await post({ authorization: `Bearer ${tokens.b}`, "x-questline-run": ids.runA })).status,
    ).toBe(400);
  });
  it("routes changes through each area's autonomy level", async () => {
    const c = await connect(tokens.b);
    const level = (areas: Record<string, number>, budget?: number) =>
      admin.account.update({
        where: { id: ids.b },
        data: {
          autonomy: {
            areas: Object.fromEntries(
              Object.entries(areas).map(([a, l]) => [
                a,
                { level: l, since: new Date().toISOString() },
              ]),
            ),
            ...(budget ? { budget } : {}),
          },
        },
      });
    // The planner starts at L2: an estimate and a subtask apply, an edit waits, another account's task is refused.
    const r = await call(c, "propose_changes", {
      reason: "Measured pace",
      changes: [
        { op: "set_estimate", taskId: ids.taskB, estimateMin: 45 },
        { op: "add_subtask", parentId: ids.taskB, task: { title: "Smoke lineups" } },
        { op: "update_task", taskId: ids.taskB, fields: { priority: 5 } },
        { op: "set_estimate", taskId: ids.taskA, estimateMin: 10 },
      ],
    });
    expect(r.data).toMatchObject({ applied: 2, waiting: 1 });
    expect(r.data.refused).toEqual([{ index: 3, why: "no task with that id" }]);
    const b = await admin.task.findUniqueOrThrow({ where: { id: ids.taskB } });
    expect(b.estimateMin).toBe(45);
    expect(b.priority).toBe(0);
    expect(await admin.task.count({ where: { parentId: ids.taskB } })).toBe(1);
    expect(
      (await admin.task.findUniqueOrThrow({ where: { id: ids.taskA } })).estimateMin,
    ).toBeNull();

    // A locked task's changes wait, even low-risk ones.
    await admin.task.update({ where: { id: ids.taskB }, data: { locked: true } });
    const locked = await call(c, "propose_changes", {
      reason: "r",
      changes: [{ op: "set_estimate", taskId: ids.taskB, estimateMin: 50 }],
    });
    expect(locked.data).toMatchObject({ applied: 0, waiting: 1 });
    await admin.task.update({ where: { id: ids.taskB }, data: { locked: false } });

    // L3 applies everything up to the budget; over it, changes wait.
    await level({ planner: 3 }, 3);
    const l3 = await call(c, "propose_changes", {
      reason: "r",
      changes: [
        { op: "update_task", taskId: ids.taskB, fields: { priority: 7 } },
        { op: "update_task", taskId: ids.taskB, fields: { title: "Mirage executes" } },
      ],
    });
    // Two applied today already: one more fits.
    expect(l3.data).toMatchObject({ applied: 1, waiting: 1 });

    // L0 writes nothing.
    await level({ planner: 0 });
    const l0 = await call(c, "propose_changes", {
      reason: "r",
      changes: [{ op: "set_estimate", taskId: ids.taskB, estimateMin: 5 }],
    });
    expect(l0.data).toMatchObject({ applied: 0, waiting: 0 });
    expect(l0.data.refused[0].why).toContain("Observe");
    await c.close();
  });

  it("takes a connected app's OAuth token for its account only, and points others to sign-in (7.6)", async () => {
    const grant = async (scope: string, o: { expired?: boolean; resource?: string } = {}) => {
      const token = `qla_${newToken().slice(4)}`;
      await admin.oAuthGrant.create({
        data: {
          accountId: ids.a,
          clientId: "https://claude.test/client.json",
          clientName: "Claude",
          redirectUri: "https://claude.test/cb",
          scope,
          resource: o.resource ?? resourceUrl(),
          accessHash: hashToken(token),
          accessExpiresAt: new Date(Date.now() + (o.expired ? -1 : 1) * 3_600_000),
        },
      });
      return token;
    };

    // No token: the challenge names the protected resource metadata and the scope.
    const none = await post();
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toMatch(
      /^Bearer resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp", scope="questline"$/,
    );
    const stale = await post({
      authorization: `Bearer ${await grant("questline", { expired: true })}`,
    });
    expect(stale.status).toBe(401);
    expect(stale.headers.get("www-authenticate")).toContain('error="invalid_token"');
    const elsewhere = await grant("questline", { resource: "https://other.test/mcp" });
    expect((await post({ authorization: `Bearer ${elsewhere}` })).status).toBe(401);

    const full = await connect(await grant("questline"));
    const tasks = await call(full, "list_tasks");
    expect(JSON.stringify(tasks.data)).toContain("Mirage smokes");
    expect(JSON.stringify(tasks.data)).not.toContain("Secret B task");
    expect((await full.listTools()).tools.map((t) => t.name)).toContain("propose_changes");
    await full.close();

    // Read only: the tools that change anything are not there.
    const reader = await connect(await grant("questline:read"));
    const names = (await reader.listTools()).tools.map((t) => t.name);
    expect(names).toContain("list_tasks");
    expect(names).not.toContain("propose_changes");
    expect(names).not.toContain("comment");
    await reader.close();

    // A connected app has no AI run to claim.
    const app = await grant("questline");
    expect(
      (await post({ authorization: `Bearer ${app}`, "x-questline-run": ids.runA })).status,
    ).toBe(400);
  });
});
