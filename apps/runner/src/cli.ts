/**
 * Questline AI runner. Works only for the owner (OWNER_STEAM_ID): friends bring their own AI.
 *
 *   worker                 run the queue until stopped (the systemd service)
 *   once                   look at the queue once and run at most one job
 *   enqueue <job> [json]   queue a job, for example: enqueue ping
 *   approve <runId>        let a run that waits for your OK go ahead
 *   cancel <runId>         drop a queued or waiting run
 *   status                 usage, mode, queue and the last runs
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { ROUTES, pace, priorityOf } from "@questline/ai";
import { asAccount, createDb, type Db } from "@questline/db";
import { agyProvider } from "./agy";
import { claudeProvider } from "./claude";
import { JOBS } from "./jobs";
import { ownerAccountId, prismaStore } from "./store";
import { prepareWorkdir, tick, type WorkerDeps } from "./worker";

const env = process.env;
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

function deps(db: Db, accountId: string): WorkerDeps {
  const token = env.RUNNER_MCP_TOKEN;
  return {
    store: prismaStore(db, accountId),
    providers: {
      claude: claudeProvider(env.RUNNER_CLAUDE_BIN || "claude"),
      gemini: env.RUNNER_AGY_BIN
        ? agyProvider(env.RUNNER_AGY_BIN, env.RUNNER_AGY_MODEL || undefined)
        : null,
    },
    // With agy set up, Gemini runs first to keep Claude usage; RUNNER_PREFER=claude restores the plan's table.
    preferGemini: !!env.RUNNER_AGY_BIN && env.RUNNER_PREFER !== "claude",
    geminiModel: env.RUNNER_AGY_MODEL || undefined,
    workdir: env.RUNNER_WORKDIR || join(homedir(), "runner-workspace"),
    mcp: token
      ? { url: env.RUNNER_MCP_URL || `http://127.0.0.1:${env.MCP_PORT || 3200}/mcp`, token }
      : null,
    log,
  };
}

async function worker(db: Db, accountId: string, loop: boolean) {
  const d = deps(db, accountId);
  await prepareWorkdir(d.workdir);
  if (!d.mcp) log("RUNNER_MCP_TOKEN is not set: jobs that read Questline will fail");
  if (!d.providers.gemini)
    log("RUNNER_AGY_BIN is not set: Claude only; Gemini routes fall back to rules");
  else
    log(
      d.preferGemini
        ? "Gemini first, Claude when Gemini is set aside"
        : "Claude first (RUNNER_PREFER=claude)",
    );
  // `once` can run beside the service, so only the service clears runs a stopped runner left behind.
  if (!loop) return void (await tick(d));
  const interrupted = await d.store.failInterrupted(new Date());
  if (interrupted) log(`${interrupted} run(s) left running by a previous runner marked failed`);

  const pollMs = Number(env.RUNNER_POLL_MS || 10_000);
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => (stopping = true));
  log(`runner started for account ${accountId}`);
  while (!stopping) {
    try {
      // Right after a run, look again at once: more may be due.
      if ((await tick(d)) === "ran") continue;
    } catch (err) {
      log(`tick failed: ${err instanceof Error ? err.stack : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  log("runner stopped");
}

async function enqueue(db: Db, accountId: string, job: string, rawInput?: string) {
  const route = ROUTES[job];
  if (!route || !JOBS[job]) {
    throw new Error(
      `Unknown job "${job}". Jobs the runner can run: ${Object.keys(JOBS).join(", ")}`,
    );
  }
  const input = rawInput ? JSON.parse(rawInput) : {};
  const planned = route.normal;
  const run = await asAccount(db, accountId, (tx) =>
    tx.aiRun.create({
      data: {
        accountId,
        job,
        trigger: "user",
        priority: priorityOf(route.class),
        input,
        provider:
          planned.provider === "claude" || planned.provider === "gemini"
            ? planned.provider
            : "none",
        model: planned.provider === "claude" ? planned.model : "none",
        effort: "effort" in planned ? planned.effort : "none",
        outcome: "QUEUED",
      },
    }),
  );
  console.log(run.id);
}

async function move(db: Db, accountId: string, id: string, to: "approve" | "cancel") {
  const { count } = await asAccount(db, accountId, (tx) =>
    to === "approve"
      ? tx.aiRun.updateMany({
          where: { id, accountId, outcome: "AWAITING_APPROVAL" },
          data: { outcome: "QUEUED", approvedAt: new Date(), notBefore: null },
        })
      : tx.aiRun.updateMany({
          where: { id, accountId, outcome: { in: ["QUEUED", "AWAITING_APPROVAL"] } },
          data: { outcome: "CANCELLED", finishedAt: new Date() },
        }),
  );
  if (!count) {
    throw new Error(
      to === "approve" ? `No run ${id} is waiting for approval` : `No queued or waiting run ${id}`,
    );
  }
  console.log(to === "approve" ? `Approved ${id}` : `Cancelled ${id}`);
}

const fmt = (d: Date | null) => (d ? d.toLocaleString() : "-");
const num = (n: number | null, unit = "%") =>
  n === null ? "?" : `${Math.round(n * 10) / 10}${unit}`;

async function status(db: Db, accountId: string) {
  const store = prismaStore(db, accountId);
  const p = pace(await store.latestUsage(), new Date());
  console.log(
    `Mode ${p.mode} (${p.reason}). Week ${num(p.weekPct)} used, ${num(p.passedPct)} passed, resets ${fmt(p.weekResetsAt)}. ` +
      `5-hour ${num(p.fiveHourPct)}. Last reading ${fmt(p.readAt)}${p.stale ? " (stale)" : ""}.`,
  );
  const [open, recent] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.aiRun.findMany({
        where: { accountId, outcome: { in: ["QUEUED", "AWAITING_APPROVAL", "RUNNING"] } },
        orderBy: [{ priority: "asc" }, { queuedAt: "asc" }],
      }),
      tx.aiRun.findMany({
        where: { accountId, finishedAt: { not: null } },
        orderBy: { finishedAt: "desc" },
        take: 10,
      }),
    ]),
  );
  console.log(`\nQueue (${open.length}):`);
  for (const r of open) {
    console.log(
      `  ${r.id}  ${r.job}  ${r.outcome}  not before ${fmt(r.notBefore)}  ${r.note ?? ""}`,
    );
  }
  console.log(`\nLast runs:`);
  for (const r of recent) {
    console.log(
      `  ${r.id}  ${r.job}  ${r.outcome}  ${r.provider} ${r.model} ${r.effort}  ${fmt(r.finishedAt)}  ` +
        `week ${num(r.weekPctBefore)} → ${num(r.weekPctAfter)}  $${r.costUsdEstimate?.toFixed(4) ?? "?"}` +
        (r.error ? `\n      ${r.error}` : ""),
    );
  }
}

const [cmd, ...args] = process.argv.slice(2);
const db = createDb();
try {
  const accountId = await ownerAccountId(db, env.OWNER_STEAM_ID);
  switch (cmd) {
    case "worker":
      await worker(db, accountId, true);
      break;
    case "once":
      await worker(db, accountId, false);
      break;
    case "enqueue":
      if (!args[0]) throw new Error("Usage: enqueue <job> [json input]");
      await enqueue(db, accountId, args[0], args[1]);
      break;
    case "approve":
    case "cancel":
      if (!args[0]) throw new Error(`Usage: ${cmd} <runId>`);
      await move(db, accountId, args[0], cmd);
      break;
    case "status":
      await status(db, accountId);
      break;
    default:
      throw new Error(
        "Commands: worker, once, enqueue <job> [json], approve <runId>, cancel <runId>, status",
      );
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
