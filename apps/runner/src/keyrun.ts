// The key runner (7.5): runs friends' AI jobs on their own Anthropic API key, never on the owner's plans.
//
// - It is a separate service, as its own Linux user with an empty home: no plan sign-in exists for it.
// - Claude runs with `--bare` and only ANTHROPIC_API_KEY in its environment, so a missing or refused
//   key fails the run instead of falling back on any plan.
// - The key is sealed by the website with this runner's public key; only this runner opens it, for
//   one run, and never writes it anywhere.
// - Each run may spend at most what is left of the friend's monthly cap (`--max-budget-usd`); at the
//   cap, runs fail with a clear reason until the next month or a higher cap.
// - The AI reaches Questline over MCP with a token made for that run, on the friend's account only,
//   and deleted when the run ends.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { MODELS, ROUTES, type Effort } from "@questline/ai";
import { KeyError, openKey } from "@questline/ai/keys";
import { capOf, isKeyJob, monthStart, runBudget } from "@questline/ai/own";
import { claudeProvider } from "./claude";
import { localExecutor, prepareWorkdir, type ExecRequest } from "./exec";
import { JOBS, loadJob } from "./jobs";
import { emptyResult, type ProviderResult } from "./provider";
import type { RunPatch } from "./store";

export interface KeyRun {
  id: string;
  job: string;
  input: unknown;
}

export interface KeyRunnerDeps {
  /** The friends whose AI is their own key (`key_accounts()`). */
  accounts(): Promise<string[]>;
  /** The account's oldest queued run that is due, or null. */
  next(accountId: string, now: Date): Promise<KeyRun | null>;
  /** The sealed key and the cap; null when the account no longer uses a key. */
  key(accountId: string): Promise<{ sealed: string; capUsd: number | null } | null>;
  /** What the account's key runs cost since `since`, in US dollars. */
  spent(accountId: string, since: Date): Promise<number>;
  /** QUEUED to RUNNING; false when another runner took it. */
  claim(accountId: string, runId: string, patch: RunPatch): Promise<boolean>;
  update(accountId: string, runId: string, patch: RunPatch): Promise<void>;
  /** A token for this run, on this account only; `drop` deletes it. */
  token(accountId: string, runId: string): Promise<{ token: string; drop(): Promise<void> }>;
  /** Runs Claude with this key. */
  run(req: ExecRequest, apiKey: string): Promise<ProviderResult>;
  privateKey: string;
  mcpUrl: string | null;
  now?: () => Date;
  log?: (msg: string) => void;
}

/** A friend's job runs on its usual Claude route; a job routed to Gemini or rules runs on Sonnet. */
export function keyRoute(job: string): { model: string; effort: Effort } {
  const r = ROUTES[job]?.normal;
  return r?.provider === "claude"
    ? { model: r.model, effort: r.effort }
    : { model: MODELS.sonnet, effort: "medium" };
}

const fail = (error: string, now: Date): RunPatch => ({
  outcome: "FAILED",
  error,
  finishedAt: now,
  paidBy: "key",
});

/** One look over every key account: runs at most one job each. Returns how many ran. */
export async function keyTick(deps: KeyRunnerDeps): Promise<number> {
  const clock = deps.now ?? (() => new Date());
  let ran = 0;
  for (const accountId of await deps.accounts()) {
    const run = await deps.next(accountId, clock());
    if (!run) continue;
    const say = (m: string) => deps.log?.(`key run ${run.id} (${run.job}): ${m}`);
    const spec = JOBS[run.job];
    if (!spec || !isKeyJob(run.job)) {
      await deps.update(
        accountId,
        run.id,
        fail("This job does not run on a friend's key.", clock()),
      );
      say("not a key job");
      continue;
    }
    const k = await deps.key(accountId);
    if (!k) continue;
    const cap = capOf(k.capUsd);
    const budget = runBudget(
      spec.maxBudgetUsd,
      cap,
      await deps.spent(accountId, monthStart(clock())),
    );
    if (budget === null) {
      await deps.update(
        accountId,
        run.id,
        fail(
          `Your monthly cap of $${cap} is reached. Raise it in Settings, or wait for next month.`,
          clock(),
        ),
      );
      say("cap reached");
      continue;
    }
    const route = keyRoute(run.job);
    const started = clock();
    if (
      !(await deps.claim(accountId, run.id, {
        outcome: "RUNNING",
        provider: "claude",
        model: route.model,
        effort: route.effort,
        paidBy: "key",
        startedAt: started,
      }))
    )
      continue;
    ran++;

    let apiKey: string;
    try {
      apiKey = openKey(k.sealed, deps.privateKey);
    } catch (e) {
      const why =
        e instanceof KeyError ? "Your key cannot be read. Save it again in Settings." : String(e);
      await deps.update(accountId, run.id, fail(why, clock()));
      say("key cannot be opened");
      continue;
    }

    const useMcp = spec.mcpTools.length > 0;
    let token: Awaited<ReturnType<KeyRunnerDeps["token"]>> | null = null;
    let result: ProviderResult;
    try {
      if (useMcp && !deps.mcpUrl) throw new Error("The MCP server's address is not set.");
      if (useMcp) token = await deps.token(accountId, run.id);
      const { prompt, schema } = await loadJob(spec, run.input);
      result = await deps.run(
        {
          runId: run.id,
          provider: "claude",
          model: route.model,
          effort: route.effort,
          prompt,
          schema,
          mcpTools: spec.mcpTools,
          builtinTools: spec.builtinTools,
          maxTurns: spec.maxTurns,
          maxBudgetUsd: budget,
          timeoutMs: spec.timeoutMs,
          mcp: useMcp ? { url: deps.mcpUrl!, token: token!.token } : null,
        },
        apiKey,
      );
    } catch (e) {
      result = emptyResult(e instanceof Error ? e.message : String(e));
    } finally {
      await token?.drop().catch(() => undefined);
    }
    const error =
      result.failure === "auth"
        ? "Anthropic refused your key. Check it in Settings."
        : result.error;
    await deps.update(accountId, run.id, {
      outcome: result.ok ? "OK" : "FAILED",
      result: (result.structured ??
        (result.text !== null ? { text: result.text } : null)) as RunPatch["result"],
      error: result.ok ? null : error,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cacheReadTokens: result.cacheReadTokens,
      cacheWriteTokens: result.cacheWriteTokens,
      numTurns: result.numTurns,
      toolCalls: result.toolCalls,
      costUsdEstimate: result.costUsd,
      durationMs: result.durationMs,
      finishedAt: clock(),
    });
    say(result.ok ? `ok, $${(result.costUsd ?? 0).toFixed(4)}` : `failed: ${error}`);
  }
  return ran;
}

/**
 * Runs Claude for a friend: `--bare` (only an API key, never a plan's sign-in), the house rules given
 * as a system prompt (bare mode reads no CLAUDE.md), and an environment holding nothing but the key,
 * the path and a home made for this run alone and deleted after it: no friend's session is ever on
 * disk when another friend's run starts.
 */
export function keyExecutor(base: string, bin = "claude") {
  return async (req: ExecRequest, apiKey: string) => {
    await mkdir(base, { recursive: true, mode: 0o700 });
    const dir = await mkdtemp(join(base, "run-"));
    const workdir = join(dir, "work");
    const home = join(dir, "home");
    try {
      await prepareWorkdir(workdir);
      await mkdir(home, { mode: 0o700 });
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        LANG: process.env.LANG ?? "C.UTF-8",
        TZ: process.env.TZ,
        HOME: home,
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        TMPDIR: process.env.TMPDIR,
        DISABLE_AUTOUPDATER: "1",
        ANTHROPIC_API_KEY: apiKey,
      };
      const provider = claudeProvider(bin, {
        auth: "key",
        env,
        extraArgs: ["--bare", "--append-system-prompt-file", join(workdir, "CLAUDE.md")],
      });
      return await localExecutor({ providers: { claude: provider, gemini: null }, workdir })(req);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
