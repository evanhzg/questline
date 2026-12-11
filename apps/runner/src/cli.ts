/**
 * Questline AI runner. Works only for the owner (OWNER_STEAM_ID): friends bring their own AI.
 *
 *   worker                 run the queue until stopped (the systemd service)
 *   once                   look at the queue once and run at most one job
 *   enqueue <job> [json]   queue a job, for example: enqueue ping
 *   approve <runId>        let a run that waits for your OK go ahead
 *   cancel <runId>         drop a queued or waiting run
 *   status                 usage, mode, queue and the last runs
 *   plan                   plan today and the next six days now (the worker also does it nightly)
 *   recalibrate            measure pace and recalibrate open task estimates now (also weekly)
 *   evolution              scan metrics, sessions and check-ins for evolution signals now
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { ROUTES, STATUS_HEARTBEAT_MS, pace } from "@questline/ai";
import { asAccount, createDb, type Db } from "@questline/db";
import { MC_PACK_KEYS } from "@questline/minecraft";
import { scanEvolutionSignals } from "@questline/planner/evolution-store";
import { recalibrateEstimates, weeklyRecalibrate } from "@questline/planner/recalibrate-store";
import { accountZone, packPlan } from "@questline/planner/store";
import { agyProvider } from "./agy";
import { claudeProvider } from "./claude";
import { localExecutor, prepareWorkdir } from "./exec";
import { JOBS } from "./jobs";
import { GOAL_JOB, nightly, type NightlyDeps, type NightlyState } from "./nightly";
import { notifyTick, sendNotice } from "./notify";
import { digestTick, type DigestDeps, type DigestState } from "./digest";
import { digestOf } from "@questline/planner/autonomy";
import { parseLanes, translateTick } from "./translate";
import { walkthroughTick } from "./walkthrough";
import { buildsTick } from "./builds";
import { tailorTick } from "./tailor";
import { structureTick } from "./ai-structures";
import { structuresTick } from "./structures";
import { applyExports } from "./recipes";
import { prismaNotify } from "./notify-send";
import { executorInfo, remoteExecutor } from "./remote";
import { hasRunFor, ownerAccountId, prismaStore, queueRun } from "./store";
import { drain, tick, type RunLane, type WorkerDeps } from "./worker";

const env = process.env;
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

/**
 * The worker's dependencies. With RUNNER_EXECUTOR set (the VPS, see deploy/ai-user.sh), the AI runs in
 * the AI executor as its own user; `refresh` asks it whether agy is set up, and returns why when it
 * cannot be reached. Without it, the AI runs in this process (development).
 */
async function deps(db: Db, accountId: string) {
  const token = env.RUNNER_MCP_TOKEN;
  const base = {
    store: prismaStore(db, accountId),
    // Gemini runs first whenever it is set up, to keep Claude usage; RUNNER_PREFER=claude restores the plan's table.
    preferGemini: env.RUNNER_PREFER !== "claude",
    geminiModel: env.RUNNER_AGY_MODEL || undefined,
    mcp: token
      ? { url: env.RUNNER_MCP_URL || `http://127.0.0.1:${env.MCP_PORT || 3200}/mcp`, token }
      : null,
    log,
  };
  const socket = env.RUNNER_EXECUTOR;
  if (socket) {
    const d: WorkerDeps = { ...base, executor: remoteExecutor(socket), geminiAvailable: false };
    const refresh = async (): Promise<string | null> => {
      try {
        d.geminiAvailable = (await executorInfo(socket)).gemini;
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    };
    return { d, refresh, where: `the AI executor at ${socket}` };
  }
  const workdir = env.RUNNER_WORKDIR || join(homedir(), "runner-workspace");
  await prepareWorkdir(workdir);
  const gemini = env.RUNNER_AGY_BIN ? agyProvider(env.RUNNER_AGY_BIN) : null;
  const d: WorkerDeps = {
    ...base,
    executor: localExecutor({
      providers: { claude: claudeProvider(env.RUNNER_CLAUDE_BIN || "claude"), gemini },
      workdir,
    }),
    geminiAvailable: gemini !== null,
  };
  return { d, refresh: async () => null, where: "this process (RUNNER_EXECUTOR is not set)" };
}

/**
 * Tells the settings page (4.2) what the runner sees: whether the executor answers, whether agy is set
 * up, and which provider goes first. Written when it changes, and every few minutes as a sign of life.
 */
function statusReporter(d: WorkerDeps) {
  let last = "";
  let at = 0;
  return async (down: string | null) => {
    const look = {
      executor: { reachable: !down, error: down },
      order: d.preferGemini ? ("gemini-first" as const) : ("claude-first" as const),
      // With the executor down, what it last said about agy still stands.
      ...(!down && { gemini: { installed: d.geminiAvailable } }),
    };
    const key = JSON.stringify(look);
    if (key === last && Date.now() - at < STATUS_HEARTBEAT_MS) return;
    try {
      await d.store.recordStatus({ ...look, seenAt: new Date().toISOString() });
      last = key;
      at = Date.now();
    } catch (err) {
      log(`could not save the AI status: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}

async function worker(db: Db, accountId: string, loop: boolean) {
  const { d, refresh, where } = await deps(db, accountId);
  const report = statusReporter(d);
  log(`AI runs in ${where}`);
  if (!d.mcp) log("RUNNER_MCP_TOKEN is not set: jobs that read Questline will fail");
  let down = await refresh();
  await report(down);
  if (down) log(`${down}; jobs wait until it answers`);
  else if (!d.geminiAvailable)
    log("agy is not set up: Claude only; Gemini routes fall back to rules");
  else
    log(
      d.preferGemini
        ? "Gemini first, Claude when Gemini is set aside"
        : "Claude first (RUNNER_PREFER=claude)",
    );
  // `once` can run beside the service, so only the service clears runs a stopped runner left behind.
  if (!loop) {
    if (down) throw new Error(down);
    return void (await tick(d));
  }
  const interrupted = await d.store.failInterrupted(new Date());
  if (interrupted) log(`${interrupted} run(s) left running by a previous runner marked failed`);

  const pollMs = Number(env.RUNNER_POLL_MS || 10_000);
  const nightlyDeps: NightlyDeps = {
    zone: async () => (await accountZone(db, accountId)).tz,
    pack: (now) => packPlan(db, accountId, now),
    goalsQueued: (day) => hasRunFor(db, accountId, GOAL_JOB, day),
    queueGoals: (day) => queueRun(db, accountId, GOAL_JOB, { day }, "schedule"),
    recalibrate: (now) => weeklyRecalibrate(db, accountId, now),
    scanEvolution: (now) => scanEvolutionSignals(db, accountId, now),
    log,
  };
  const nightlyState: NightlyState = { doneFor: null };
  const translateLangs = (env.RUNNER_TRANSLATE ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (translateLangs.length) log(`translating the quest book into: ${translateLangs.join(", ")}`);
  let translateLanes: RunLane[] = [];
  try {
    translateLanes = parseLanes(env.RUNNER_TRANSLATE_LANES);
  } catch (err) {
    log(`${err instanceof Error ? err.message : String(err)}; translating one batch at a time`);
  }
  if (translateLangs.length && translateLanes.length) {
    log(`translation lanes: ${translateLanes.map((l) => l.name).join(", ")}`);
  }
  // Lane runs go on in the background while the loop keeps looking at the queue.
  d.parallel = translateLanes.length > 0;
  const providerOpen = async (provider: RunLane["provider"]) => {
    const s = await d.store.aiSettings();
    if (provider === "claude") return s.providers.claude;
    const paused = d.state?.geminiPausedUntil;
    return d.geminiAvailable && s.providers.gemini && !(paused && paused > new Date());
  };
  const walkthroughNotes = ["1", "true", "on"].includes((env.RUNNER_WALKTHROUGH ?? "").trim());
  if (walkthroughNotes) log("writing notes on the default walkthrough");
  const buildDrafts = ["1", "true", "on"].includes((env.RUNNER_BUILDS ?? "").trim());
  if (buildDrafts) log("drafting the builds library");
  const tailorRuns = ["1", "true", "on"].includes((env.RUNNER_TAILOR ?? "").trim());
  if (tailorRuns) log("tailoring the walkthrough when the game moves");
  const structureDrafts = ["1", "true", "on"].includes((env.RUNNER_STRUCTURE ?? "").trim());
  if (structureDrafts) log("drawing 3D models for the builds library");
  // Shared game data is written with the connection that owns the tables (the app role only reads it).
  const packDb = env.APP_DATABASE_URL && env.DATABASE_URL ? createDb(env.DATABASE_URL) : db;
  const notifyDeps = prismaNotify(db, accountId, env, log);
  // The AI's daily digest (7.1): what it changed on its own, at 08:00, through the same channels.
  const digestDeps: DigestDeps = {
    zone: notifyDeps.zone,
    digest: (from, to) => asAccount(db, accountId, (tx) => digestOf(tx, accountId, from, to)),
    record: notifyDeps.record,
    settings: notifyDeps.settings,
    send: (settings, n) => sendNotice(notifyDeps, settings, n),
    log,
  };
  const digestState: DigestState = { doneFor: null };
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => (stopping = true));
  log(`runner started for account ${accountId}`);
  while (!stopping) {
    try {
      // The nightly re-plan needs no AI, so it runs whether or not the executor answers.
      await nightly(nightlyDeps, nightlyState, new Date());
    } catch (err) {
      log(`nightly re-plan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The quest book's translation (5.5, 5.17), across every loaded Minecraft pack.
      for (const gameKey of MC_PACK_KEYS) {
        await translateTick(db, packDb, accountId, translateLangs, new Date(), log, {
          lanes: translateLanes,
          providerOpen,
          gameKey,
        });
      }
    } catch (err) {
      log(`translation failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The AI's notes on the default walkthrough (5.6, 5.17), only while RUNNER_WALKTHROUGH is on.
      for (const gameKey of MC_PACK_KEYS) {
        await walkthroughTick(db, packDb, accountId, walkthroughNotes, new Date(), log, gameKey);
      }
    } catch (err) {
      log(`walkthrough notes failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The server's recipe export (5.9), once every part is in. No AI.
      await applyExports(db, packDb, accountId, log);
    } catch (err) {
      log(`recipe export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The builds library (5.8, 5.17): drafts while RUNNER_BUILDS is on; the owner's answers are always published.
      for (const gameKey of MC_PACK_KEYS) {
        await buildsTick(db, packDb, accountId, buildDrafts, new Date(), log, gameKey);
      }
    } catch (err) {
      log(`builds library failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // Builds in 3D (5.11): the owner's uploads and captures, checked and published. No AI.
      await structuresTick(db, packDb, accountId, log);
    } catch (err) {
      log(`builds in 3D failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The AI's 3D models (5.12, 5.17): drawn while RUNNER_STRUCTURE is on; the owner's answers are always published.
      for (const gameKey of MC_PACK_KEYS) {
        await structureTick(db, packDb, accountId, structureDrafts, new Date(), log, gameKey);
      }
    } catch (err) {
      log(`AI 3D models failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // The tailored walkthrough (5.10, 5.17): runs while RUNNER_TAILOR is on; finished ones always apply.
      for (const gameKey of MC_PACK_KEYS) {
        await tailorTick(db, packDb, accountId, tailorRuns, new Date(), log, gameKey);
      }
    } catch (err) {
      log(`tailored walkthrough failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      // Block notifications need no AI either.
      await notifyTick(notifyDeps, new Date());
    } catch (err) {
      log(`notifications failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      await digestTick(digestDeps, digestState, new Date());
    } catch (err) {
      log(`AI digest failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      const now = await refresh();
      if (now !== down) log(now ? `${now}; jobs wait until it answers` : "AI executor is back");
      down = now;
      await report(down);
      // Right after a run, look again at once: more may be due.
      if (!down && (await tick(d)) === "ran") continue;
    } catch (err) {
      log(`tick failed: ${err instanceof Error ? err.stack : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  // Lane runs still going on finish and record their results (a stop cut short is marked failed on the next start).
  await drain(d);
  log("runner stopped");
}

async function enqueue(db: Db, accountId: string, job: string, rawInput?: string) {
  if (!ROUTES[job] || !JOBS[job]) {
    throw new Error(
      `Unknown job "${job}". Jobs the runner can run: ${Object.keys(JOBS).join(", ")}`,
    );
  }
  const input = rawInput ? JSON.parse(rawInput) : {};
  console.log(await queueRun(db, accountId, job, input, "user"));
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

async function plan(db: Db, accountId: string) {
  const s = await packPlan(db, accountId);
  const hours = (min: number) => `${Math.round((min / 60) * 10) / 10} h`;
  console.log(
    `Planned ${s.from} to ${s.to}: ${s.blocks} blocks, ${hours(s.plannedMin)} of tasks ` +
      `(${s.created} new, ${s.removed} removed).`,
  );
  for (const u of s.unplaced) {
    console.log(
      `  ${u.reason === "due" ? "short before due" : "no room"}: ${u.title} (${hours(u.minutes)})`,
    );
  }
}

async function recalibrate(db: Db, accountId: string) {
  const r = await recalibrateEstimates(db, accountId);
  console.log(
    `Estimate recalibration: ${r.paces} pace bucket(s), ${r.proposed} proposed ` +
      `(${r.applied} applied, ${r.waiting} waiting, ${r.refused} refused).`,
  );
}

async function evolution(db: Db, accountId: string) {
  const s = await scanEvolutionSignals(db, accountId);
  console.log(
    `Evolution signals: ${s.detected} detected, ${s.created} proposed` +
      (s.skippedCooldown ? `, ${s.skippedCooldown} on cooldown` : "") +
      ".",
  );
}

const fmt = (d: Date | null) => (d ? d.toLocaleString() : "-");
const num = (n: number | null, unit = "%") =>
  n === null ? "?" : `${Math.round(n * 10) / 10}${unit}`;

async function status(db: Db, accountId: string) {
  const store = prismaStore(db, accountId);
  const ai = await store.aiSettings();
  const p = pace(await store.latestUsage(), new Date(), ai.usage);
  console.log(
    `Mode ${p.mode} (${p.reason}). Week ${num(p.weekPct)} used, ${num(p.passedPct)} passed, resets ${fmt(p.weekResetsAt)}. ` +
      `5-hour ${num(p.fiveHourPct)}. Last reading ${fmt(p.readAt)}${p.stale ? " (stale)" : ""}.`,
  );
  const u = ai.usage;
  console.log(
    `Limits: scheduled ${u.scheduledPct}% and on demand ${u.interactivePct}% of the week; lean ${u.leanAhead} ` +
      `and paused ${u.pauseAhead} points ahead, paused at ${u.pauseWeekPct}% of the week; no job above ` +
      `${u.fiveHourCeiling}% of the 5-hour window; asks above ${u.askAbovePct}% of the week` +
      (ai.askFirst.length ? `; always asks: ${ai.askFirst.join(", ")}` : "") +
      ".",
  );
  const jobs = Object.entries(ai.jobs).map(
    ([job, s]) =>
      `${job} ${s.off ? "off" : [s.model ?? "plan's model", s.effort ?? "plan's effort"].join(" ")}`,
  );
  console.log(
    `Settings: Claude ${ai.providers.claude ? "on" : "off"}, Gemini ${ai.providers.gemini ? "on" : "off"}` +
      (jobs.length ? `; ${jobs.join(", ")}` : "; every job as the plan's table") +
      ".",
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
    case "plan":
      await plan(db, accountId);
      break;
    case "recalibrate":
      await recalibrate(db, accountId);
      break;
    case "evolution":
      await evolution(db, accountId);
      break;
    default:
      throw new Error(
        "Commands: worker, once, enqueue <job> [json], approve <runId>, cancel <runId>, status, plan, recalibrate, evolution",
      );
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
