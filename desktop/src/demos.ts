// CS2 demos (6.2): the agent finds each match's demo on this PC, reads it with demoparser2 and sends
// Questline the round events. The demo itself never leaves the PC.
//   FACEIT: the demo downloaded from the match room lands in Downloads, named after the match.
//   Premier and Competitive: Download in the game's Watch tab saves it in CS2's replays folder.
// It reads files the game or the browser wrote; it never opens, reads or injects into the game.
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createZstdDecompress, gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import {
  buildDemo,
  demoFile,
  EVENT_NAMES,
  EVENT_OTHER_PROPS,
  EVENT_PLAYER_PROPS,
  positionTicks,
  TICK_PROPS,
  type DemoDoc,
  type DemoFile,
  type DemoLine,
  type Packing,
  type RawEvent,
  type RawTick,
} from "@questline/cs2";

/** Demos older than this are left alone (official demos expire; old ones add little). */
export const DEMO_MAX_AGE_DAYS = 90;
/** A demo answered "later" (the match is not known to Questline yet) is tried again after this. */
const RETRY_MS = 15 * 60_000;
/** ...for at most this long. */
const GIVE_UP_MS = 2 * 86_400_000;

/** The body of POST /api/cs2/demos. */
export interface DemoBody {
  source: DemoFile["source"];
  sourceId: string;
  fileName: string;
  /** When the file was written: the match's time for a demo with no other date. */
  fileTime: string;
  doc: DemoDoc;
}

export type DemoSendResult =
  | { ok: true; created: boolean; line: DemoLine | null; result: string | null; map: string }
  | { ok: true; later: string }
  | { ok: true; skipped: string }
  | { ok: false; error: string };

export interface DemoState {
  status: "sent" | "skipped" | "failed" | "later";
  at: string;
  size: number;
  note?: string;
  firstTry?: string;
}

export interface DemoDeps {
  /** Reads a plain .dem file. */
  parse: (path: string) => DemoDoc;
  unpack: (from: string, packing: Packing, to: string) => Promise<void>;
  send?: (body: DemoBody) => Promise<DemoSendResult>;
  notify: (title: string, body: string) => Promise<void>;
  say: (msg: string) => void;
  state: Map<string, DemoState>;
  saveState: () => void;
  /** Where packed demos are unpacked for reading, then deleted. */
  tmp: string;
}

export type DemoOutcome =
  { kind: "ignored" } | { kind: "done"; status: DemoState["status"]; note?: string };

const keyOf = (f: DemoFile) => `${f.source}:${f.sourceId}`;

/** Whether a demo file is due: one the agent reads, recent, not handled (or due again). */
export function isDue(path: string, deps: Pick<DemoDeps, "state">, now = Date.now()): boolean {
  const f = demoFile(basename(path));
  if (!f) return false;
  let st: { size: number; mtimeMs: number };
  try {
    st = statSync(path);
  } catch {
    return false;
  }
  if (now - st.mtimeMs > DEMO_MAX_AGE_DAYS * 86_400_000) return false;
  const known = deps.state.get(keyOf(f));
  if (!known) return true;
  if (known.status === "later")
    return (
      now - Date.parse(known.at) >= RETRY_MS &&
      now - Date.parse(known.firstTry ?? known.at) < GIVE_UP_MS
    );
  // A failed reading is tried again only when the file changed (downloaded again).
  return known.status === "failed" && known.size !== st.size;
}

const lineText = (map: string, result: string | null, line: DemoLine | null) =>
  `${map.replace(/^de_/, "")}${result ? ` ${result}` : ""}${
    line ? `: ${line.kills}-${line.deaths}, ADR ${Math.round(line.adr)}, KAST ${line.kast}%` : ""
  }`;

/** Reads one demo and sends it. Demos are handled one at a time by the caller. */
export async function handleDemo(
  path: string,
  deps: DemoDeps,
  now = new Date(),
): Promise<DemoOutcome> {
  const name = basename(path);
  const f = demoFile(name);
  if (!f) return { kind: "ignored" };
  const key = keyOf(f);
  const st = statSync(path);
  const prev = deps.state.get(key);
  const record = (status: DemoState["status"], note?: string): DemoOutcome => {
    deps.state.set(key, {
      status,
      at: now.toISOString(),
      size: st.size,
      ...(note ? { note } : {}),
      ...(status === "later" ? { firstTry: prev?.firstTry ?? now.toISOString() } : {}),
    });
    deps.saveState();
    return { kind: "done", status, note };
  };

  let doc: DemoDoc;
  let plain = path;
  try {
    if (f.packing !== "none") {
      mkdirSync(deps.tmp, { recursive: true });
      plain = join(deps.tmp, `${f.sourceId}.dem`);
      await deps.unpack(path, f.packing, plain);
    }
    const started = Date.now();
    doc = deps.parse(plain);
    deps.say(
      `${name}: read in ${((Date.now() - started) / 1000).toFixed(1)} s: ${doc.map}, ${doc.rounds.length} rounds, ${doc.kills.length} kills`,
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    deps.say(`${name}: could not be read: ${error}`);
    return record("failed", error.slice(0, 300));
  } finally {
    if (plain !== path) rmSync(plain, { force: true });
  }
  if (!doc.rounds.length) return record("skipped", "no rounds played in this demo");

  if (!deps.send) {
    deps.say(`${name}: not sent: set QUESTLINE_URL and QUESTLINE_TOKEN`);
    return { kind: "done", status: "failed", note: "not sent" };
  }
  const result = await deps.send({
    source: f.source,
    sourceId: f.sourceId,
    fileName: name.slice(0, 200),
    fileTime: new Date(st.mtimeMs).toISOString(),
    doc,
  });
  if (!result.ok) {
    // Not recorded: the next look tries again.
    deps.say(`${name}: not sent: ${result.error}`);
    return { kind: "done", status: "failed", note: result.error };
  }
  if ("later" in result) {
    deps.say(`${name}: ${result.later}`);
    return record("later", result.later);
  }
  if ("skipped" in result) {
    deps.say(`${name}: not kept: ${result.skipped}`);
    return record("skipped", result.skipped);
  }
  const text = lineText(result.map, result.result, result.line);
  deps.say(`${name}: ${result.created ? "sent" : "already sent"}: ${text}`);
  if (result.created)
    await deps.notify(`CS2 demo read: ${text}`, "Round by round on Questline's coach page.");
  return record("sent");
}

// ---------- Folders ----------

/** Steam's library folders, from steamapps/libraryfolders.vdf, the install folder first. */
export function steamLibraries(root: string, toLocal: (p: string) => string = (p) => p): string[] {
  const out = [root];
  try {
    const vdf = readFileSync(join(root, "steamapps", "libraryfolders.vdf"), "utf8");
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) {
      const p = toLocal(m[1]!.replace(/\\\\/g, "\\"));
      if (!out.includes(p)) out.push(p);
    }
  } catch {
    // No list: the install folder alone.
  }
  return out;
}

/** CS2's replays folder in each library that has the game. */
export function replayFolders(libraries: string[]): string[] {
  return libraries
    .map((lib) =>
      join(
        lib,
        "steamapps",
        "common",
        "Counter-Strike Global Offensive",
        "game",
        "csgo",
        "replays",
      ),
    )
    .filter((p) => existsSync(p));
}

/** Demo files in the folders, oldest first. */
export function listDemos(folders: string[]): string[] {
  const found: { path: string; at: number }[] = [];
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!demoFile(name)) continue;
      const path = join(folder, name);
      try {
        found.push({ path, at: statSync(path).mtimeMs });
      } catch {
        // Gone since the listing.
      }
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.path);
}

/**
 * Looks at the folders every so often and hands each due demo, once its size holds, to `onDemo`, one at
 * a time. Demos already there when the agent starts count too (unlike screenshots): a match played
 * while the agent was off still gets read.
 */
export class DemoWatcher {
  private sizes = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private folders: () => string[],
    private due: (path: string) => boolean,
    private onDemo: (path: string) => Promise<unknown>,
    private intervalMs = 30_000,
  ) {}

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
  }

  /** One look. Public for tests. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const path of listDemos(this.folders())) {
        if (!this.due(path)) continue;
        let size: number;
        try {
          size = statSync(path).size;
        } catch {
          continue;
        }
        if (size > 0 && this.sizes.get(path) === size) {
          this.sizes.delete(path);
          await this.onDemo(path).catch(() => undefined);
        } else this.sizes.set(path, size);
      }
    } finally {
      this.busy = false;
    }
  }
}

// ---------- The real parts ----------

/** Unpacks a FACEIT demo (gzip or zstd) to a plain file. */
export async function unpackDemo(from: string, packing: Packing, to: string) {
  if (packing === "none") return;
  await pipeline(
    createReadStream(from),
    packing === "gzip" ? createGunzip() : createZstdDecompress(),
    createWriteStream(to),
  );
}

interface Demoparser {
  parseHeader(path: string): Record<string, string>;
  parseEvents(path: string, events: string[], player?: string[], other?: string[]): RawEvent[];
  parseTicks(path: string, props: string[], ticks?: number[]): RawTick[];
}

let parser: Demoparser | undefined;
/** demoparser2, loaded on first use so the rest of the agent runs without it. */
function demoparser(): Demoparser {
  parser ??= createRequire(import.meta.url)("@laihoe/demoparser2") as Demoparser;
  return parser;
}

/** Reads a plain .dem with demoparser2: header, the events in one pass, then positions. */
export function parseDemo(path: string): DemoDoc {
  const p = demoparser();
  const header = p.parseHeader(path);
  const events = p.parseEvents(path, [...EVENT_NAMES], EVENT_PLAYER_PROPS, EVENT_OTHER_PROPS);
  const ticks = positionTicks(events);
  return buildDemo({
    header,
    events,
    ticks: ticks.length ? p.parseTicks(path, TICK_PROPS, ticks) : [],
  });
}

/** Posts a demo's events with the device token, gzip (the site takes 1 MB a request). */
export async function postDemo(
  url: string,
  token: string,
  body: DemoBody,
): Promise<DemoSendResult> {
  try {
    const res = await fetch(`${url}/api/cs2/demos`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "content-encoding": "gzip",
      },
      body: gzipSync(JSON.stringify(body)),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401) return { ok: false, error: "Questline refused the device token." };
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 202 && typeof json.later === "string")
      return { ok: true, later: json.later };
    if (res.status === 422 && typeof json.skipped === "string")
      return { ok: true, skipped: json.skipped };
    if (!res.ok) return { ok: false, error: `Questline answered ${res.status}.` };
    return {
      ok: true,
      created: res.status === 201,
      line: (json.line as DemoLine | null) ?? null,
      result: typeof json.result === "string" ? json.result : null,
      map: typeof json.map === "string" ? json.map : body.doc.map,
    };
  } catch (e) {
    return {
      ok: false,
      error: `Questline could not be reached (${e instanceof Error ? e.message : e}).`,
    };
  }
}

/** The agent's record of demos it handled, kept in its home folder. */
export function loadDemoState(file: string): Map<string, DemoState> {
  try {
    return new Map(
      Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, DemoState>),
    );
  } catch {
    return new Map();
  }
}

export function saveDemoState(file: string, state: Map<string, DemoState>) {
  writeFileSync(file, JSON.stringify(Object.fromEntries(state), null, 1));
}

// ---------- FACEIT's own route ----------

export interface WantedDemo {
  source: "faceit";
  sourceId: string;
  url: string;
}

/** The most a downloaded demo may weigh. */
const MAX_DOWNLOAD = 1024 * 1024 * 1024;

/** FACEIT demos Questline can hand out links for (only with FACEIT's Downloads API on the server). */
export async function fetchWanted(url: string, token: string): Promise<WantedDemo[]> {
  try {
    const res = await fetch(`${url}/api/cs2/demos/wanted`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { demos?: WantedDemo[] };
    return (json.demos ?? []).filter(
      (d) =>
        d.source === "faceit" &&
        /^1-[0-9a-f-]{36}$/.test(d.sourceId) &&
        d.url.startsWith("https://"),
    );
  } catch {
    return [];
  }
}

/** Downloads a demo to `to`, refusing anything over 1 GB. */
export async function downloadDemo(link: string, to: string, f: typeof fetch = fetch) {
  const res = await f(link, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`download answered ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_DOWNLOAD)
    throw new Error("demo too large");
  let seen = 0;
  const { Readable, Transform } = await import("node:stream");
  const cap = new Transform({
    transform(chunk: Buffer, _enc, done) {
      seen += chunk.length;
      done(seen > MAX_DOWNLOAD ? new Error("demo too large") : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as never), cap, createWriteStream(to));
}

/**
 * Downloads and reads each demo Questline asks for, one at a time, under FACEIT's own file name so it
 * is handled like a demo from Downloads; the download is deleted after.
 */
export async function readWanted(wanted: WantedDemo[], deps: DemoDeps, download = downloadDemo) {
  for (const w of wanted) {
    const packing = /\.zst(\?|$)/i.test(new URL(w.url).pathname) ? "zst" : "gz";
    const name = `${w.sourceId}-1-1.dem.${packing}`;
    const key = `faceit:${w.sourceId}`;
    if (deps.state.get(key)?.status === "sent") continue;
    mkdirSync(deps.tmp, { recursive: true });
    const file = join(deps.tmp, name);
    try {
      deps.say(`${name}: downloading from FACEIT`);
      await download(w.url, file);
      await handleDemo(file, deps);
    } catch (e) {
      deps.say(`${name}: not downloaded: ${e instanceof Error ? e.message : e}`);
    } finally {
      rmSync(file, { force: true });
    }
  }
}
