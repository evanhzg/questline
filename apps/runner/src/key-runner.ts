/**
 * The key runner (7.5): friends' AI jobs on their own Anthropic API key. A separate service from the
 * owner's runner (deploy/systemd/questline-key-runner.service), as its own Linux user with no plan
 * sign-in. See keyrun.ts for the guards.
 *
 *   key-runner          run until stopped
 *   key-runner once     look once and run at most one job per account
 *
 * Environment (/etc/questline/key-runner.env, written by deploy/key-runner.sh): APP_DATABASE_URL (the
 * restricted role: row-level security applies), KEY_RUNNER_PRIVATE_KEY (PEM), MCP_PORT or RUNNER_MCP_URL,
 * KEY_RUNNER_HOME (where each run gets a home of its own), RUNNER_POLL_MS.
 */
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { asAccount, createDb, type Db, type Prisma } from "@questline/db";
import { keyExecutor, keyTick, type KeyRunnerDeps } from "./keyrun";
import type { RunPatch } from "./store";

const env = process.env;
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

const data = (p: RunPatch) =>
  ({
    ...p,
    result: p.result === null ? undefined : p.result,
  }) as Prisma.AiRunUpdateManyMutationInput;

export function prismaKeyDeps(
  db: Db,
  o: { privateKey: string; mcpUrl: string | null; home: string },
): KeyRunnerDeps {
  const as = <T>(accountId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    asAccount(db, accountId, fn);
  return {
    privateKey: o.privateKey,
    mcpUrl: o.mcpUrl,
    log,
    accounts: async () =>
      (await db.$queryRaw<{ id: string }[]>`SELECT key_accounts() AS id`).map((r) => r.id),
    next: (accountId, now) =>
      as(accountId, (tx) =>
        tx.aiRun.findFirst({
          where: {
            accountId,
            outcome: "QUEUED",
            OR: [{ notBefore: null }, { notBefore: { lte: now } }],
          },
          orderBy: [{ priority: "asc" }, { queuedAt: "asc" }],
          select: { id: true, job: true, input: true },
        }),
      ),
    key: (accountId) =>
      as(accountId, async (tx) => {
        const a = await tx.account.findUnique({
          where: { id: accountId },
          select: { aiMode: true, aiKeyEncrypted: true, aiCapUsd: true, isOwner: true },
        });
        // Never the owner, whatever the row says: the owner's AI is the owner's plans.
        if (!a || a.isOwner || a.aiMode !== "OWN_API_KEY" || !a.aiKeyEncrypted) return null;
        return { sealed: a.aiKeyEncrypted, capUsd: a.aiCapUsd };
      }),
    spent: (accountId, since) =>
      as(accountId, async (tx) => {
        const s = await tx.aiRun.aggregate({
          where: { accountId, paidBy: "key", startedAt: { gte: since } },
          _sum: { costUsdEstimate: true },
        });
        return s._sum.costUsdEstimate ?? 0;
      }),
    claim: (accountId, runId, patch) =>
      as(accountId, async (tx) => {
        const { count } = await tx.aiRun.updateMany({
          where: { id: runId, accountId, outcome: "QUEUED" },
          data: { ...data(patch), attempts: { increment: 1 } },
        });
        return count === 1;
      }),
    update: async (accountId, runId, patch) => {
      await as(accountId, (tx) =>
        tx.aiRun.updateMany({ where: { id: runId, accountId }, data: data(patch) }),
      );
    },
    token: async (accountId, runId) => {
      const token = `qlt_${randomBytes(32).toString("base64url")}`;
      const device = await as(accountId, (tx) =>
        tx.device.create({
          data: {
            accountId,
            kind: "AI_CLIENT",
            label: `Key runner, run ${runId.slice(-6)}`,
            tokenHash: createHash("sha256").update(token).digest("hex"),
          },
          select: { id: true },
        }),
      );
      return {
        token,
        drop: async () => {
          await as(accountId, (tx) =>
            tx.device.deleteMany({ where: { id: device.id, accountId } }),
          );
        },
      };
    },
    run: keyExecutor(o.home),
  };
}

async function main() {
  const privateKey = env.KEY_RUNNER_PRIVATE_KEY;
  if (!privateKey)
    throw new Error("KEY_RUNNER_PRIVATE_KEY is not set (deploy/README.md, Friends' AI)");
  if (!env.APP_DATABASE_URL)
    throw new Error("APP_DATABASE_URL is not set: the key runner uses only the app role");
  const db = createDb(env.APP_DATABASE_URL);
  const deps = prismaKeyDeps(db, {
    privateKey,
    mcpUrl: env.RUNNER_MCP_URL || `http://127.0.0.1:${env.MCP_PORT || 3200}/mcp`,
    home: env.KEY_RUNNER_HOME || join(homedir(), "key-runner"),
  });
  // A run cut short by a stop: failed, so the friend sees it and can try again.
  for (const accountId of await deps.accounts())
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.updateMany({
        where: { accountId, outcome: "RUNNING", paidBy: "key" },
        data: {
          outcome: "FAILED",
          error: "Stopped by a restart. Try again.",
          finishedAt: new Date(),
        },
      }),
    );
  if (process.argv[2] === "once") return void (await keyTick(deps));
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => (stopping = true));
  const pollMs = Number(env.RUNNER_POLL_MS || 10_000);
  log("key runner started");
  while (!stopping) {
    try {
      if ((await keyTick(deps)) > 0) continue;
    } catch (err) {
      log(`key tick failed: ${err instanceof Error ? err.stack : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  log("key runner stopped");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
