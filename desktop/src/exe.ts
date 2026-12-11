// questline-agent.exe (7.5): the desktop agent's AI runner as one Windows program for friends, with no
// Node or repository to install. Built by scripts/build-exe.mjs as a Node single executable.
//
// First start: it asks for the connection code from Questline (Settings, Your AI, Connect my PC) and
// keeps it in %APPDATA%\Questline\agent.json. Then it runs the friend's jobs with Claude Code or
// Antigravity signed in on this PC, like `pnpm --filter @questline/desktop ai`.
//
// It is also Antigravity's gate: agy calls it back with the gate script's path for each tool call.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

declare const AGENT_VERSION: string;

export interface AgentConfig {
  url: string;
  token: string;
}

/** Reads a connection code: "QL1-" and base64url JSON with the site's address and a desktop token. */
export function readCode(code: string): AgentConfig | null {
  const m = /^QL1-([\w-]+)$/.exec(code.trim());
  if (!m) return null;
  try {
    const { u, t } = JSON.parse(Buffer.from(m[1]!, "base64url").toString()) as {
      u?: unknown;
      t?: unknown;
    };
    if (typeof u !== "string" || typeof t !== "string" || !/^https?:\/\/[^\s]+$/.test(u))
      return null;
    return { url: u.replace(/\/+$/, ""), token: t };
  } catch {
    return null;
  }
}

const appData = () => process.env.APPDATA || join(homedir(), ".config");
const localData = () => process.env.LOCALAPPDATA || join(homedir(), ".local", "share");
const configFile = () => join(appData(), "Questline", "agent.json");

async function config(): Promise<AgentConfig> {
  const file = configFile();
  if (existsSync(file) && !process.argv.includes("--reconnect")) {
    const c = JSON.parse(readFileSync(file, "utf8")) as AgentConfig;
    if (c.url && c.token) return c;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log("Questline agent: first start.");
  console.log(
    "On Questline, open Settings, Your AI, choose My plan, on my PC, then Connect my PC.",
  );
  const ask = () => process.stdout.write("Paste the connection code here: ");
  ask();
  // Line by line, in order: question() drops lines that arrive before it asks.
  for await (const line of rl) {
    const c = readCode(line);
    if (c) {
      rl.close();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(c, null, 2), { mode: 0o600 });
      console.log(`Saved in ${file}. Start with --reconnect to use another code.`);
      return c;
    }
    console.log("That is not a connection code (it starts with QL1-). Try again.");
    ask();
  }
  throw new Error("no connection code was given");
}

/** The job prompts, schemas and agy's gate, packed in the program, unpacked once per version. */
function unpackAgents(): string {
  const dir = join(localData(), "Questline", `agents-${AGENT_VERSION}`);
  if (!existsSync(join(dir, "CLAUDE.md"))) {
    const sea = process.getBuiltinModule("node:sea") as {
      getAsset(key: string, encoding: string): string;
    };
    const files = JSON.parse(sea.getAsset("agents.json", "utf8")) as Record<string, string>;
    for (const [path, text] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
  }
  return dir;
}

async function main() {
  // agy's gate: `questline-agent.exe <...>\agy-gate.cjs <tools> <folder>`. A single executable sees its
  // own path twice at the start of argv; the gate reads its arguments from argv[2].
  const gateAt = process.argv.findIndex((a, i) => i > 0 && a.endsWith("agy-gate.cjs"));
  if (gateAt > 0) {
    const gate = resolve(process.argv[gateAt]!);
    process.argv.splice(1, gateAt, gate);
    createRequire(gate)(gate);
    return;
  }

  process.title = "Questline agent";
  console.log(`Questline agent ${AGENT_VERSION}`);
  const cfg = await config();
  process.env.QUESTLINE_AGENTS_DIR = unpackAgents();
  const { aiLoop, httpAiDeps } = await import("./ai");
  await aiLoop(
    httpAiDeps(cfg.url, cfg.token, join(localData(), "Questline"), {
      claude: process.env.QUESTLINE_CLAUDE || "claude",
      agy: process.env.QUESTLINE_AGY || "agy",
    }),
  );
}

if (typeof AGENT_VERSION !== "undefined") {
  main().catch(async (e) => {
    console.error(`\nThe agent stopped: ${e instanceof Error ? e.message : e}`);
    // Started with a double click: keep the window open long enough to read why.
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("Press Enter to close.");
    process.exit(1);
  });
}
