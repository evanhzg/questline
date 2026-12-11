import { z } from "zod";
import { ROUTES, priorityOf } from "@questline/ai";
import { ANTHROPIC_KEY, keyHint, sealKey } from "@questline/ai/keys";
import { CAP_MAX_USD, CAP_MIN_USD, capOf, monthStart } from "@questline/ai/own";
import { asAccount, type Db } from "@questline/db";
import { expirePcRuns, PC_ONLINE_MS, PC_WAIT_HOURS } from "./pcRuns";

/**
 * A friend's own AI (7.5): rules only, or their Anthropic API key. The key is sealed here with the key
 * runner's public key (KEY_RUNNER_PUBLIC_KEY) and never read back: this app cannot open it. The owner's
 * AI is the owner's plans, set on the AI section; none of this applies to the owner.
 */
export type OwnAiMode = "RULES_ONLY" | "OWN_API_KEY" | "OWN_PLAN_DESKTOP";

export interface OwnAiView {
  mode: OwnAiMode;
  /** The saved key's last characters, or null. */
  hint: string | null;
  capUsd: number;
  capSet: boolean;
  spentUsd: number;
  /** False until the server has the key runner's public key: keys cannot be saved yet. */
  ready: boolean;
  /** "My plan, on my PC": whether the desktop agent asked lately, and jobs waiting for it. */
  pc: { online: boolean; lastSeen: string | null; waiting: number; waitHours: number };
  /** The last run on the key, for the test button. */
  last: { job: string; outcome: string; error: string | null; at: string } | null;
}

export class OwnAiError extends Error {}

const publicKey = () => process.env.KEY_RUNNER_PUBLIC_KEY || null;

export async function loadOwnAi(db: Db, accountId: string, now = new Date()): Promise<OwnAiView> {
  return asAccount(db, accountId, async (tx) => {
    const mode = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { aiMode: true },
    });
    if (mode.aiMode === "OWN_PLAN_DESKTOP") await expirePcRuns(tx, accountId, now);
    const [a, spent, last, agent, waiting] = await Promise.all([
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { aiMode: true, aiKeyHint: true, aiKeyEncrypted: true, aiCapUsd: true },
      }),
      tx.aiRun.aggregate({
        where: { accountId, paidBy: "key", startedAt: { gte: monthStart(now) } },
        _sum: { costUsdEstimate: true },
      }),
      tx.aiRun.findFirst({
        where: { accountId },
        orderBy: { queuedAt: "desc" },
        select: { job: true, outcome: true, error: true, queuedAt: true },
      }),
      tx.device.findFirst({
        where: { accountId, kind: "DESKTOP_AGENT", lastSeen: { not: null } },
        orderBy: { lastSeen: "desc" },
        select: { lastSeen: true },
      }),
      tx.aiRun.count({ where: { accountId, outcome: "QUEUED" } }),
    ]);
    const seen = agent?.lastSeen ?? null;
    return {
      mode: a.aiMode === "OWN_API_KEY" || a.aiMode === "OWN_PLAN_DESKTOP" ? a.aiMode : "RULES_ONLY",
      hint: a.aiKeyEncrypted ? a.aiKeyHint : null,
      capUsd: capOf(a.aiCapUsd),
      capSet: a.aiCapUsd !== null,
      spentUsd: Math.round((spent._sum.costUsdEstimate ?? 0) * 100) / 100,
      ready: publicKey() !== null,
      pc: {
        online: seen !== null && now.getTime() - seen.getTime() < PC_ONLINE_MS,
        lastSeen: seen?.toISOString() ?? null,
        waiting,
        waitHours: PC_WAIT_HOURS,
      },
      last: last
        ? {
            job: last.job,
            outcome: last.outcome,
            error: last.error,
            at: last.queuedAt.toISOString(),
          }
        : null,
    };
  });
}

export const ownAiInput = z.union([
  z.object({ key: z.string().trim().max(300) }).strict(),
  z.object({ removeKey: z.literal(true) }).strict(),
  z.object({ capUsd: z.number().int().min(CAP_MIN_USD).max(CAP_MAX_USD) }).strict(),
  z.object({ mode: z.enum(["RULES_ONLY", "OWN_API_KEY", "OWN_PLAN_DESKTOP"]) }).strict(),
]);

/** One change from the page. Throws OwnAiError with a reason it can show. */
export async function saveOwnAi(
  db: Db,
  accountId: string,
  input: z.infer<typeof ownAiInput>,
): Promise<OwnAiView> {
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { isOwner: true, aiKeyEncrypted: true },
    });
    if (a.isOwner) throw new OwnAiError("Your AI is your own plans, set in the AI section.");
    let data: Parameters<typeof tx.account.update>[0]["data"];
    if ("key" in input) {
      const pub = publicKey();
      if (!pub)
        throw new OwnAiError("Keys cannot be saved yet: the server is not set up for them.");
      if (!ANTHROPIC_KEY.test(input.key))
        throw new OwnAiError("That is not an Anthropic API key (it starts with sk-ant-).");
      data = {
        aiKeyEncrypted: sealKey(input.key, pub),
        aiKeyHint: keyHint(input.key),
        aiMode: "OWN_API_KEY",
      };
    } else if ("removeKey" in input) {
      data = { aiKeyEncrypted: null, aiKeyHint: null, aiMode: "RULES_ONLY" };
    } else if ("capUsd" in input) {
      data = { aiCapUsd: input.capUsd };
    } else {
      if (input.mode === "OWN_API_KEY" && !a.aiKeyEncrypted)
        throw new OwnAiError("Save a key first.");
      data = { aiMode: input.mode };
    }
    await tx.account.update({ where: { id: accountId }, data });
  });
  return loadOwnAi(db, accountId);
}

/**
 * Queues a small test job on the friend's own AI: the key runner takes it within seconds, or their PC
 * the next time its agent asks.
 */
export async function testOwnKey(db: Db, accountId: string): Promise<string> {
  return asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { isOwner: true, aiMode: true, aiKeyEncrypted: true },
    });
    if (a.isOwner) throw new OwnAiError("Your AI is your own plans, set in the AI section.");
    if (a.aiMode === "RULES_ONLY") throw new OwnAiError("Choose your key or your PC first.");
    if (a.aiMode === "OWN_API_KEY" && !a.aiKeyEncrypted) throw new OwnAiError("Save a key first.");
    const waiting = await tx.aiRun.count({
      where: { accountId, job: "ping", outcome: { in: ["QUEUED", "RUNNING"] } },
    });
    if (waiting) throw new OwnAiError("A test is already on its way.");
    const run = await tx.aiRun.create({
      data: {
        accountId,
        job: "ping",
        trigger: "user",
        priority: priorityOf(ROUTES.ping!.class),
        provider: "claude",
        model: "pending",
        effort: "low",
        paidBy: a.aiMode === "OWN_API_KEY" ? "key" : "pc",
        outcome: "QUEUED",
      },
      select: { id: true },
    });
    return run.id;
  });
}
