/**
 * The AI executor: runs `claude` and `agy` for the runner, as the `questline-ai` user.
 *
 * That user holds the CLIs' sign-ins and nothing else. It cannot read /etc/questline (database
 * passwords, session secret) or the runner's memory, so neither can the AI. The runner sends it jobs
 * over a Unix socket (remote.ts), one request per run, at most MAX_RUNS at once (translation lanes and
 * one other job); the MCP token for the run arrives with the job.
 *
 *   node --import tsx src/executor.ts
 *
 * Settings, all optional: EXECUTOR_SOCKET (/run/questline-ai/executor.sock), RUNNER_CLAUDE_BIN,
 * RUNNER_AGY_BIN (default ~/.local/bin/agy; Gemini is on when that file exists), RUNNER_WORKDIR.
 */
import { access, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { agyProvider } from "./agy";
import { claudeProvider } from "./claude";
import { localExecutor, prepareWorkdir } from "./exec";
import { serveExecutor } from "./remote";

export const DEFAULT_SOCKET = "/run/questline-ai/executor.sock";

const env = process.env;
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

async function main() {
  const socket = env.EXECUTOR_SOCKET || DEFAULT_SOCKET;
  const workdir = env.RUNNER_WORKDIR || join(homedir(), "runner-workspace");
  const agyBin = env.RUNNER_AGY_BIN || join(homedir(), ".local", "bin", "agy");
  const gemini = await access(agyBin, constants.X_OK).then(
    () => true,
    () => false,
  );
  await prepareWorkdir(workdir);
  const executor = localExecutor({
    providers: {
      claude: claudeProvider(env.RUNNER_CLAUDE_BIN || "claude"),
      gemini: gemini ? agyProvider(agyBin) : null,
    },
    workdir,
  });
  const server = await serveExecutor(socket, executor, { gemini }, log);
  log(`AI executor listening on ${socket}; Gemini ${gemini ? "on" : `off (no ${agyBin})`}`);
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
}

if (import.meta.filename === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
