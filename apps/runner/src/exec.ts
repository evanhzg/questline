/**
 * Runs one AI job with `claude` or `agy`: sets up the run's MCP access, calls the CLI, cleans up.
 *
 * The worker decides what runs; this module only runs it. On the VPS it runs in the AI executor
 * (executor.ts) as its own user, which cannot read the server's secrets. In development, and before
 * the executor is set up, the worker calls it in-process.
 */
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Effort } from "@questline/ai";
import { agentsDir } from "./jobs";
import { emptyResult, type Provider, type ProviderResult } from "./provider";

/** Everything needed to run one job. It holds no database access: the AI reaches Questline over MCP. */
export interface ExecRequest {
  runId: string;
  provider: "claude" | "gemini";
  /** The pinned Claude model, or a Gemini model name (null: agy's default). */
  model: string | null;
  effort: Effort;
  prompt: string;
  schema: string | null;
  mcpTools: string[];
  builtinTools: string[];
  maxTurns: number;
  maxBudgetUsd: number;
  timeoutMs: number;
  /** The MCP server and the runner's token, or null when the job uses no MCP tools. */
  mcp: { url: string; token: string } | null;
}

export type Executor = (req: ExecRequest, signal?: AbortSignal) => Promise<ProviderResult>;

/** Copies the house rules into the workdir. It sits outside the repo, so the repo's CLAUDE.md is not loaded. */
export async function prepareWorkdir(workdir: string) {
  await mkdir(workdir, { recursive: true, mode: 0o700 });
  await chmod(workdir, 0o700);
  await copyFile(join(agentsDir(), "CLAUDE.md"), join(workdir, "CLAUDE.md"));
}

/**
 * agy has no per-run config, so for each Gemini run the executor edits three of its files and undoes
 * the edits afterwards, keeping anything else in them. Checked against agy 1.5.24 on the VPS:
 * - config/mcp_config.json: the Questline server, with the run's header;
 * - antigravity-cli/settings.json: a grant per tool of the job, `mcp(questline/<tool>)`. Without it,
 *   agy refuses every MCP call when nobody is there to approve it;
 * - config/hooks.json: agents/agy-gate.cjs, which denies any other tool (shell, files, web).
 */
export const agyPaths = (geminiDir = join(homedir(), ".gemini")) => ({
  mcpConfig: join(geminiDir, "config", "mcp_config.json"),
  hooks: join(geminiDir, "config", "hooks.json"),
  settings: join(geminiDir, "antigravity-cli", "settings.json"),
  toolDescriptions: join(geminiDir, "antigravity-cli", "mcp", "questline"),
});
const gate = () => join(agentsDir(), "agy-gate.cjs");
const GRANT = "mcp(questline/";

type Json = Record<string, any>;

/** Reads one of agy's JSON files, lets `edit` change it, and writes it back readable by this user only. */
async function editAgyJson(path: string, edit: (j: Json) => void, undo = false) {
  let json: Json = {};
  try {
    // agy creates some of these files empty on its first start.
    const text = await readFile(path, "utf8");
    if (text.trim()) json = JSON.parse(text);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      if (undo) return;
    } else {
      if (undo) return; // undoing: leave a file we cannot read alone
      throw new Error(
        `cannot read ${path} (${(err as Error).message}); remove comments from it or delete it`,
      );
    }
  }
  edit(json);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(json, null, 2), { mode: 0o600 });
  await chmod(path, 0o600);
}

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Windows (the friend's PC agent): double quotes, which no Windows path contains. */
const quote = (s: string) => (process.platform === "win32" ? `"${s}"` : sh(s));

/** Sets agy up for one run: MCP server, grants and gate. */
async function setUpAgy(
  paths: ReturnType<typeof agyPaths>,
  tools: string[],
  mcp: { url: string; headers: Record<string, string> } | null,
) {
  if (mcp) {
    await editAgyJson(paths.mcpConfig, (j) => {
      j.mcpServers = {
        ...j.mcpServers,
        questline: { disabled: false, serverUrl: mcp.url, headers: mcp.headers },
      };
    });
  }
  await editAgyJson(paths.settings, (j) => {
    const allow: string[] = (j.permissions?.allow ?? []).filter(
      (g: string) => !g.startsWith(GRANT),
    );
    j.permissions = { ...j.permissions, allow: [...allow, ...tools.map((t) => `${GRANT}${t})`)] };
  });
  // The gate is installed even for jobs without tools: it is what keeps agy off the shell and files.
  const command = [process.execPath, gate(), tools.join(",") || "-", paths.toolDescriptions]
    .map(quote)
    .join(" ");
  await editAgyJson(paths.hooks, (j) => {
    j["questline-gate"] = {
      PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command, timeout: 10 }] }],
    };
  });
}

/** Undoes setUpAgy, keeping everything else in those files. */
async function tearDownAgy(paths: ReturnType<typeof agyPaths>) {
  await Promise.allSettled([
    editAgyJson(paths.mcpConfig, (j) => void delete j.mcpServers?.questline, true),
    editAgyJson(
      paths.settings,
      (j) => {
        if (!j.permissions?.allow) return;
        j.permissions.allow = j.permissions.allow.filter((g: string) => !g.startsWith(GRANT));
        if (!j.permissions.allow.length) delete j.permissions.allow;
        if (!Object.keys(j.permissions).length) delete j.permissions;
      },
      true,
    ),
    editAgyJson(paths.hooks, (j) => void delete j["questline-gate"], true),
  ]);
}

/**
 * agy's files are shared by every Gemini run of this executor, so runs take a lease on them. Runs that
 * need the very same setup (the same tools and no MCP server, as translations) share one: the first sets
 * agy up, the last undoes it. A run with an MCP server carries its own run id in the server's header, so
 * it holds agy alone. A run that needs another setup waits until no Gemini run is in progress, and while
 * it waits no new run joins the current setup. The gate is never removed while a run still uses it.
 */
export function agyLease() {
  let users = 0;
  let key: string | null = null;
  let ready: Promise<void> = Promise.resolve();
  /** The last undo, set as soon as it starts. Nothing is set up before it is done. */
  let undoing: Promise<void> = Promise.resolve();
  let waiting = 0;
  let wake: (() => void)[] = [];

  async function release(tearDown: () => Promise<unknown>) {
    if (--users > 0) return;
    key = null;
    const undo = tearDown().then(() => {});
    undoing = undo;
    await undo;
    const woken = wake;
    wake = [];
    for (const w of woken) w();
  }

  async function acquire(k: string, setUp: () => Promise<void>, tearDown: () => Promise<unknown>) {
    for (;;) {
      const u = undoing;
      await u;
      if (u !== undoing) continue;
      if (users === 0 || (key === k && waiting === 0)) break;
      waiting++;
      await new Promise<void>((r) => wake.push(r));
      waiting--;
    }
    // From the checks above to here nothing awaits, so no other run can slip in between.
    if (users++ === 0) {
      key = k;
      ready = setUp();
    }
    try {
      await ready;
    } catch (err) {
      await release(tearDown);
      throw err;
    }
  }

  return { acquire, release, inUse: () => users };
}

export interface LocalExecutorOptions {
  providers: { claude: Provider; gemini: Provider | null };
  /** Private folder the AI runs in. Holds the house rules and, during a run, Claude's MCP config. */
  workdir: string;
  /** agy's folder, ~/.gemini by default (tests use a temporary one). */
  geminiDir?: string;
}

/**
 * Runs jobs in this process, with these providers. Several may run at once (translation lanes): each
 * Claude run has its own MCP config file, and Gemini runs share agy's files through `agyLease`.
 */
export function localExecutor(o: LocalExecutorOptions): Executor {
  const lease = agyLease();
  return async (req, signal) => {
    const gemini = req.provider === "gemini";
    const provider = gemini ? o.providers.gemini : o.providers.claude;
    if (!provider) return emptyResult("agy is not set up on this runner");
    const mcpConfigPath = join(o.workdir, `run-${req.runId}.mcp.json`);
    const agy = agyPaths(o.geminiDir);
    const useMcp = req.mcpTools.length > 0;
    let leased = false;
    try {
      if (useMcp && !req.mcp) {
        throw new Error("RUNNER_MCP_TOKEN is not set: this job needs the MCP server");
      }
      const headers = req.mcp && {
        Authorization: `Bearer ${req.mcp.token}`,
        "X-Questline-Run": req.runId,
      };
      let prompt = req.prompt;
      if (gemini) {
        // With an MCP server the setup holds this run's id, so it is never shared.
        const key = useMcp ? `run:${req.runId}` : `tools:${req.mcpTools.join(",")}`;
        await lease.acquire(
          key,
          () =>
            setUpAgy(agy, req.mcpTools, useMcp ? { url: req.mcp!.url, headers: headers! } : null),
          () => tearDownAgy(agy),
        );
        leased = true;
        // Claude reads the house rules from CLAUDE.md in its folder; agy gets them in the prompt.
        prompt = `${await readFile(join(agentsDir(), "CLAUDE.md"), "utf8")}\n---\n\n${prompt}`;
      } else if (useMcp) {
        const config = { mcpServers: { questline: { type: "http", url: req.mcp!.url, headers } } };
        await writeFile(mcpConfigPath, JSON.stringify(config), { mode: 0o600 });
      }
      return await provider({
        runId: req.runId,
        model: req.model,
        effort: req.effort,
        prompt,
        schema: req.schema,
        mcpConfigPath: useMcp && !gemini ? mcpConfigPath : null,
        mcpTools: req.mcpTools,
        builtinTools: req.builtinTools,
        maxTurns: req.maxTurns,
        maxBudgetUsd: req.maxBudgetUsd,
        timeoutMs: req.timeoutMs,
        cwd: o.workdir,
        signal,
      });
    } catch (err) {
      return emptyResult(err instanceof Error ? err.message : String(err));
    } finally {
      await rm(mcpConfigPath, { force: true });
      if (leased) await lease.release(() => tearDownAgy(agy));
    }
  };
}
