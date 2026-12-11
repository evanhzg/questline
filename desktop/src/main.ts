// Questline desktop agent, screen reading part (task 1.4). Runs on the gaming PC:
//   start           watch Steam's screenshot folders and listen for the capture hotkey
//   read <file...>  read screenshots now and print what they say (--send also sends them)
//   check           show what the agent found: Tesseract, Steam folders, Questline address
//   ai              run your AI jobs on your own plan, with Claude Code on this PC (7.5, see ai.ts)
// It reads pixels the screen already shows. It never opens, reads or injects into the game.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { aiLoop, httpAiDeps } from "./ai";
import { loadConfig } from "./config";
import { Pipeline, postReading, type Deps, type Outcome, type ReadOutput } from "./pipeline";
import { steamFolders, Watcher } from "./watch";
import { localPath, runScript, startScript, steamRoot, winPath } from "./windows";

const DEFAULT_TESSERACT = "C:\\Program Files\\Tesseract-OCR\\tesseract.exe";
const cfg = loadConfig();
const captures = join(cfg.home, "captures");
const logFile = join(cfg.home, "ocr.jsonl");
const say = (msg: string) => console.log(`${new Date().toLocaleTimeString()}  ${msg}`);

/** Keeps the newest `keep` files of a folder. */
function prune(folder: string, keep: number) {
  const files = readdirSync(folder)
    .map((name) => ({ path: join(folder, name), at: statSync(join(folder, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const f of files.slice(keep)) rmSync(f.path, { force: true });
}

const deps: Deps = {
  read: async (file) =>
    JSON.parse(
      await runScript(
        "read",
        ["-Path", winPath(file), "-Tesseract", cfg.tesseract ?? DEFAULT_TESSERACT],
        120_000,
      ),
    ) as ReadOutput,
  send: cfg.url && cfg.token ? (body) => postReading(cfg.url!, cfg.token!, body) : undefined,
  notify: async (title, body) => {
    try {
      await runScript("toast", [
        "-Title",
        title,
        "-Body",
        body,
        ...(cfg.url ? ["-Url", `${cfg.url}/camos`] : []),
      ]);
    } catch (e) {
      say(`(notification failed: ${e instanceof Error ? e.message : e})`);
    }
  },
  // Every screen read, camo screen or not, so the parser can be tuned on real screens. Stays on this PC.
  log: async (entry) => {
    if (existsSync(logFile) && statSync(logFile).size > 20 * 1024 * 1024)
      renameSync(logFile, `${logFile}.old`);
    await appendFile(logFile, `${JSON.stringify(entry)}\n`);
  },
};

function report(file: string, o: Outcome) {
  const name = file.split(/[\\/]/).pop();
  if (o.kind === "seen") return say(`${name}: already read`);
  if (o.kind === "other") return say(`${name}: not an MW4 camo screen`);
  if (o.kind === "failed") return say(`${name}: ${o.error}`);
  const r = o.reading;
  const what = r.fields.map(
    (f) =>
      `${f.title.replace(`${r.weaponName}: `, "")}${f.count !== undefined ? ` ${f.count}/${f.target}` : ""}${f.done ? " done" : ""}${f.sure ? "" : " (check)"}`,
  );
  say(
    `${name}: ${r.weaponName}: ${what.join(", ") || "no fields"}${r.notes.length ? `; ${r.notes.join(" ")}` : ""}`,
  );
  if (o.kind === "local") say("  not sent: set QUESTLINE_URL and QUESTLINE_TOKEN");
  else say(o.created ? "  sent: waiting on the camo page" : "  already sent");
}

function folders(): string[] {
  const root = steamRoot();
  return [...(root ? steamFolders(root, cfg.steamApps) : []), ...cfg.folders.map(localPath)];
}

async function start() {
  mkdirSync(captures, { recursive: true });
  const pipeline = new Pipeline(deps);
  if (!deps.send) say("QUESTLINE_URL or QUESTLINE_TOKEN is not set: readings stay on this PC.");

  const watcher = new Watcher(folders, (file) => {
    say(`new screenshot: ${file}`);
    pipeline.add(file, "steam").then(
      (o) => report(file, o),
      (e) => say(String(e)),
    );
  });
  watcher.start();
  say(`watching ${folders().length} screenshot folder(s); Steam's F12 adds to them`);

  let hotkey: ReturnType<typeof startScript> | undefined;
  if (cfg.hotkey) {
    hotkey = startScript("hotkey", ["-Key", cfg.hotkey], (line) => {
      if (line.startsWith("ready")) return say(`press ${cfg.hotkey} in game to read the screen`);
      if (line !== "hotkey") return;
      const out = join(captures, `${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
      runScript("capture", ["-Out", winPath(out)])
        .then(() => {
          prune(captures, 30);
          return pipeline.add(out, "hotkey");
        })
        .then(
          (o) => report(out, o),
          (e) => say(String(e)),
        );
    });
    hotkey.child.on("exit", (code) => {
      if (code) say(`hotkey stopped: ${hotkey!.errors() || `exit ${code}`}`);
    });
  }

  const stop = () => {
    watcher.stop();
    hotkey?.child.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function read(files: string[], send: boolean) {
  const pipeline = new Pipeline(send ? deps : { ...deps, send: undefined, notify: async () => {} });
  for (const f of files) {
    const o = await pipeline.add(f, "hotkey");
    report(f, o);
    if ("reading" in o && o.reading) console.log(JSON.stringify(o.reading, null, 2));
  }
}

function check() {
  const tesseract = cfg.tesseract ?? DEFAULT_TESSERACT;
  const root = steamRoot();
  const found = folders();
  console.log(`Questline address  ${cfg.url ?? "not set (QUESTLINE_URL)"}`);
  console.log(`Device token       ${cfg.token ? "set" : "not set (QUESTLINE_TOKEN)"}`);
  console.log(
    `Tesseract          ${existsSync(localPath(tesseract)) ? tesseract : `missing: winget install UB-Mannheim.TesseractOCR`}`,
  );
  console.log(`Steam              ${root ?? "not found"}`);
  console.log(
    `Screenshot folders ${found.length ? found.join("\n                   ") : "none yet: press F12 in a game once"}`,
  );
  console.log(`Hotkey             ${cfg.hotkey || "off"}`);
  console.log(`Local log          ${logFile}`);
}

const [cmd = "start", ...rest] = process.argv.slice(2);
mkdirSync(cfg.home, { recursive: true });
if (cmd === "start") await start();
else if (cmd === "read" && rest.some((a) => !a.startsWith("--")))
  await read(
    rest.filter((a) => !a.startsWith("--")),
    rest.includes("--send"),
  );
else if (cmd === "check") check();
else if (cmd === "ai") {
  if (!cfg.url || !cfg.token) {
    console.error(
      "Set QUESTLINE_URL and QUESTLINE_TOKEN first (desktop/README.md, Your AI on your PC).",
    );
    process.exit(1);
  }
  await aiLoop(
    httpAiDeps(cfg.url, cfg.token, cfg.home, {
      claude: process.env.QUESTLINE_CLAUDE || "claude",
      agy: process.env.QUESTLINE_AGY || "agy",
    }),
  );
} else {
  console.error("Usage: questline-desktop start | read <file...> [--send] | check | ai");
  process.exit(1);
}
