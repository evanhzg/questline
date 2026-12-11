// Questline desktop agent, screen reading part (task 1.4). Runs on the gaming PC:
//   start           watch Steam's screenshot folders and listen for the capture hotkey
//   read <file...>  read screenshots now and print what they say (--send also sends them)
//   check           show what the agent found: Tesseract, Steam folders, Questline address
//   ai              run your AI jobs on your own plan, with Claude Code on this PC (7.5, see ai.ts)
//   demo <file...>  read CS2 demos now and print what they hold (--send also sends them; 6.2, demos.ts)
// `start` also reads each new CS2 demo: FACEIT's from Downloads, Premier's from CS2's replays folder.
// It reads pixels the screen already shows. It never opens, reads or injects into the game.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { aiLoop, httpAiDeps } from "./ai";
import { demoLine, demoResult } from "@questline/cs2";
import {
  DemoWatcher,
  fetchWanted,
  handleDemo,
  isDue,
  loadDemoState,
  parseDemo,
  postDemo,
  readWanted,
  replayFolders,
  saveDemoState,
  steamLibraries,
  unpackDemo,
  type DemoDeps,
} from "./demos";
import { loadConfig } from "./config";
import { Pipeline, postReading, type Deps, type Outcome, type ReadOutput } from "./pipeline";
import { steamFolders, Watcher } from "./watch";
import { downloadsFolder, localPath, runScript, startScript, steamRoot, winPath } from "./windows";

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

const demoStateFile = join(cfg.home, "demos.json");
const demoState = loadDemoState(demoStateFile);
const demoDeps: DemoDeps = {
  parse: parseDemo,
  unpack: unpackDemo,
  send: cfg.url && cfg.token ? (body) => postDemo(cfg.url!, cfg.token!, body) : undefined,
  notify: (title, body) => deps.notify(title, body),
  say,
  state: demoState,
  saveState: () => saveDemoState(demoStateFile, demoState),
  tmp: join(cfg.home, "demos"),
};

/** Where demos are looked for: Downloads (FACEIT), CS2's replays folders, and QUESTLINE_DEMOS. */
function demoFolders(): string[] {
  const root = steamRoot();
  const downloads = downloadsFolder();
  return [
    ...(downloads ? [downloads] : []),
    ...(root ? replayFolders(steamLibraries(root, localPath)) : []),
    ...cfg.demoFolders.map(localPath),
  ];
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

  let demos: DemoWatcher | undefined;
  if (cfg.demos) {
    // Folders change rarely, and finding them asks Windows: looked up once a minute at most.
    let found: { at: number; list: string[] } = { at: 0, list: [] };
    const cached = () => {
      if (Date.now() - found.at > 60_000) found = { at: Date.now(), list: demoFolders() };
      return found.list;
    };
    // One demo at a time, whether found in a folder or handed out by Questline.
    let queue = Promise.resolve();
    const one = (job: () => Promise<unknown>) => {
      const run = queue.then(job);
      queue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };
    demos = new DemoWatcher(
      cached,
      (p) => isDue(p, demoDeps),
      (p) => one(() => handleDemo(p, demoDeps)),
    );
    demos.start();
    // FACEIT's own route: links Questline hands out when it has FACEIT's Downloads API (every 10 min).
    if (cfg.url && cfg.token) {
      const ask = () =>
        one(async () => readWanted(await fetchWanted(cfg.url!, cfg.token!), demoDeps)).catch(
          () => undefined,
        );
      void ask();
      setInterval(ask, 10 * 60_000);
    }
    say(
      `watching ${cached().length} folder(s) for CS2 demos (QUESTLINE_CS2_DEMOS=0 turns this off)`,
    );
  }

  const stop = () => {
    demos?.stop();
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

/** Reads demos now and prints the match and each player's line; `send` also sends them. */
async function demo(files: string[], send: boolean) {
  for (const f of files) {
    if (send) {
      const o = await handleDemo(f, demoDeps);
      if (o.kind === "ignored")
        say(
          `${f}: not a demo the agent reads (FACEIT's 1-<match>.dem.gz, or CS2's match730_*.dem)`,
        );
      continue;
    }
    const plain = /\.(gz|zst)$/i.test(f) ? join(cfg.home, "demos", "check.dem") : f;
    if (plain !== f) {
      mkdirSync(join(cfg.home, "demos"), { recursive: true });
      await unpackDemo(f, /\.gz$/i.test(f) ? "gzip" : "zstd", plain);
    }
    const started = Date.now();
    const doc = parseDemo(plain);
    if (plain !== f) rmSync(plain, { force: true });
    const last = doc.rounds[doc.rounds.length - 1];
    say(
      `${doc.map}: ${doc.rounds.length} rounds, ${last ? last.score.join("-") : "no score"}, ${doc.kills.length} kills, read in ${((Date.now() - started) / 1000).toFixed(1)} s, ${Math.round(JSON.stringify(doc).length / 1024)} KB of events`,
    );
    for (const [i, p] of doc.players.entries()) {
      const l = demoLine(doc, i);
      const r = demoResult(doc, i);
      console.log(
        `  ${p.name.padEnd(20).slice(0, 20)} ${r.startSide.padEnd(2)} ${r.result ?? ""} ${String(l.kills).padStart(2)}-${String(l.deaths).padEnd(2)} ADR ${l.adr.toFixed(0).padStart(3)}  KAST ${String(l.kast).padStart(3)}%  HS ${String(l.hsPct).padStart(3)}%  open ${l.openingKills}/${l.openingDeaths}  trades ${l.tradeKills}/${l.tradedDeaths}  clutch ${l.clutchesWon}/${l.clutches}  util ${l.utilityDamage}  flashed ${l.enemiesFlashed}`,
      );
    }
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
  const df = cfg.demos ? demoFolders() : [];
  console.log(
    `CS2 demo folders   ${cfg.demos ? (df.length ? df.join("\n                   ") : "none found") : "off (QUESTLINE_CS2_DEMOS)"}`,
  );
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
else if (cmd === "demo" && rest.some((a) => !a.startsWith("--")))
  await demo(
    rest.filter((a) => !a.startsWith("--")),
    rest.includes("--send"),
  );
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
  console.error(
    "Usage: questline-desktop start | read <file...> [--send] | demo <file...> [--send] | check | ai",
  );
  process.exit(1);
}
