import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DEMO_FORMAT, type DemoDoc } from "@questline/cs2";
import {
  DemoWatcher,
  handleDemo,
  isDue,
  listDemos,
  readWanted,
  replayFolders,
  steamLibraries,
  unpackDemo,
  type DemoDeps,
  type DemoSendResult,
  type DemoState,
} from "./demos";

const dir = mkdtempSync(join(tmpdir(), "ql-demos-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FACEIT = "1-26c12c64-7170-4602-b5c3-0604b923990a-1-1.dem.gz";
const VALVE = "match730_003712345678901234567_1234567890_181.dem";
const doc: DemoDoc = {
  format: DEMO_FORMAT,
  map: "de_anubis",
  server: "",
  patch: null,
  tickrate: 64,
  players: [{ steamId: "76561197000000001", name: "Me", team: 0 }],
  rounds: [
    { n: 1, winner: "CT", reason: "t_killed", ctTeam: 0, score: [1, 0], length: 30, bomb: null },
  ],
  kills: [],
  damage: [],
  utility: [],
  blinds: [],
  positions: [],
};

const file = (name: string, body: Buffer | string = "demo") => {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
};

function deps(
  send?: (b: unknown) => Promise<DemoSendResult>,
): DemoDeps & { said: string[]; notes: string[] } {
  const said: string[] = [];
  const notes: string[] = [];
  return {
    parse: vi.fn(() => doc),
    unpack: vi.fn(unpackDemo),
    send,
    notify: async (t) => void notes.push(t),
    say: (m) => void said.push(m),
    state: new Map<string, DemoState>(),
    saveState: () => {},
    tmp: join(dir, "tmp"),
    said,
    notes,
  };
}

const line = { kills: 21, deaths: 12, adr: 95.4, kast: 76 } as never;

describe("handleDemo", () => {
  it("unpacks a FACEIT demo, reads it, sends it, and deletes the unpacked copy", async () => {
    const p = file(FACEIT, gzipSync("plain demo"));
    const sent: unknown[] = [];
    const d = deps(async (b) => {
      sent.push(b);
      return { ok: true, created: true, line, result: "win 13-4", map: "de_anubis" };
    });
    const o = await handleDemo(p, d, new Date("2026-12-11T20:00:00Z"));
    expect(o).toEqual({ kind: "done", status: "sent", note: undefined });
    expect(d.parse).toHaveBeenCalledWith(
      join(dir, "tmp", "1-26c12c64-7170-4602-b5c3-0604b923990a.dem"),
    );
    expect(existsSync(join(dir, "tmp", "1-26c12c64-7170-4602-b5c3-0604b923990a.dem"))).toBe(false);
    expect(sent[0]).toMatchObject({
      source: "faceit",
      sourceId: "1-26c12c64-7170-4602-b5c3-0604b923990a",
      fileName: FACEIT,
    });
    expect(d.notes).toEqual(["CS2 demo read: anubis win 13-4: 21-12, ADR 95, KAST 76%"]);
    expect(d.state.get("faceit:1-26c12c64-7170-4602-b5c3-0604b923990a")?.status).toBe("sent");
  });

  it("records later, skipped and unreadable demos; a send failure is tried at the next look", async () => {
    const p = file(VALVE);
    let answer: DemoSendResult = {
      ok: true,
      later: "FACEIT has not listed this match for you yet",
    };
    const d = deps(async () => answer);
    expect(
      (await handleDemo(p, d)).kind === "done" &&
        d.state.get(`valve:${VALVE.slice(0, -4)}`)?.status,
    ).toBe("later");
    answer = { ok: true, skipped: "you did not play in this match" };
    await handleDemo(p, d);
    expect(d.state.get(`valve:${VALVE.slice(0, -4)}`)?.status).toBe("skipped");

    d.state.clear();
    answer = { ok: false, error: "Questline could not be reached" };
    await handleDemo(p, d);
    expect(d.state.size).toBe(0);

    d.parse = () => {
      throw new Error("bad demo");
    };
    await handleDemo(p, d);
    expect(d.state.get(`valve:${VALVE.slice(0, -4)}`)).toMatchObject({
      status: "failed",
      note: "bad demo",
    });
  });

  it("leaves other files alone", async () => {
    expect(await handleDemo(file("pov.dem"), deps())).toEqual({ kind: "ignored" });
  });
});

describe("isDue", () => {
  const now = Date.parse("2026-12-11T20:00:00Z");
  const p = file("1-00000000-0000-4000-8000-000000000009.dem");
  const key = "faceit:1-00000000-0000-4000-8000-000000000009";
  const at = (ms: number) => new Date(ms).toISOString();

  it("takes recent demos it has not handled", () => {
    utimesSync(p, new Date(now - 86_400_000), new Date(now - 86_400_000));
    expect(isDue(p, { state: new Map() }, now)).toBe(true);
    utimesSync(p, new Date(now - 91 * 86_400_000), new Date(now - 91 * 86_400_000));
    expect(isDue(p, { state: new Map() }, now)).toBe(false);
    utimesSync(p, new Date(now - 60_000), new Date(now - 60_000));
  });

  it("tries a later one again after 15 minutes, for two days", () => {
    const st = (s: Partial<DemoState>) =>
      new Map([[key, { status: "later", size: 4, at: at(now), ...s } as DemoState]]);
    expect(isDue(p, { state: st({ at: at(now - 60_000) }) }, now)).toBe(false);
    expect(isDue(p, { state: st({ at: at(now - 16 * 60_000) }) }, now)).toBe(true);
    expect(
      isDue(
        p,
        { state: st({ at: at(now - 16 * 60_000), firstTry: at(now - 3 * 86_400_000) }) },
        now,
      ),
    ).toBe(false);
  });

  it("reads a failed one again only when the file changed", () => {
    const st = (size: number) =>
      new Map([[key, { status: "failed", size, at: at(now) } as DemoState]]);
    expect(isDue(p, { state: st(4) }, now)).toBe(false);
    expect(isDue(p, { state: st(1) }, now)).toBe(true);
    expect(
      isDue(
        p,
        { state: new Map([[key, { status: "sent", size: 1, at: at(now) } as DemoState]]) },
        now,
      ),
    ).toBe(false);
  });
});

describe("folders", () => {
  it("finds CS2's replays folder in each Steam library", () => {
    const steam = join(dir, "Steam");
    const lib2 = join(dir, "Games");
    mkdirSync(join(steam, "steamapps"), { recursive: true });
    writeFileSync(
      join(steam, "steamapps", "libraryfolders.vdf"),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steam.replace(/\\/g, "\\\\")}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${lib2}"\n\t}\n}`,
    );
    const replays = join(
      lib2,
      "steamapps",
      "common",
      "Counter-Strike Global Offensive",
      "game",
      "csgo",
      "replays",
    );
    mkdirSync(replays, { recursive: true });
    expect(steamLibraries(steam)).toEqual([steam, lib2]);
    expect(replayFolders(steamLibraries(steam))).toEqual([replays]);
  });

  it("lists only the demos the agent reads, oldest first", () => {
    const sub = join(dir, "list");
    mkdirSync(sub, { recursive: true });
    const a = join(sub, VALVE);
    const b = join(sub, FACEIT);
    writeFileSync(a, "a");
    writeFileSync(b, "b");
    writeFileSync(join(sub, `${FACEIT}.crdownload`), "c");
    utimesSync(a, new Date(2000), new Date(2000));
    utimesSync(b, new Date(1000), new Date(1000));
    expect(listDemos([sub, join(dir, "missing")])).toEqual([b, a]);
  });
});

describe("DemoWatcher", () => {
  it("hands a demo on once its size holds", async () => {
    const sub = join(dir, "watch");
    mkdirSync(sub, { recursive: true });
    const p = join(sub, VALVE);
    writeFileSync(p, "half");
    const seen: string[] = [];
    const w = new DemoWatcher(
      () => [sub],
      () => true,
      async (x) => void seen.push(x),
    );
    await w.tick();
    expect(seen).toEqual([]);
    writeFileSync(p, "the whole demo");
    await w.tick();
    expect(seen).toEqual([]);
    await w.tick();
    expect(seen).toEqual([p]);
  });
});

describe("FACEIT's own route", () => {
  it("downloads each demo Questline asks for, reads it, and deletes the download", async () => {
    const sent: unknown[] = [];
    const d = deps(async (b) => {
      sent.push(b);
      return { ok: true, created: true, line, result: "win 13-4", map: "de_anubis" };
    });
    d.unpack = vi.fn(async (_from: string, _packing: string, to: string) =>
      writeFileSync(to, "plain"),
    );
    d.state.set("faceit:1-00000000-0000-4000-8000-00000000000b", {
      status: "sent",
      size: 1,
      at: "",
    });
    const got: string[] = [];
    await readWanted(
      [
        {
          source: "faceit",
          sourceId: "1-00000000-0000-4000-8000-00000000000a",
          url: "https://cdn.example/x.dem.zst?sig=1",
        },
        {
          source: "faceit",
          sourceId: "1-00000000-0000-4000-8000-00000000000b",
          url: "https://cdn.example/y.dem.gz",
        },
      ],
      d,
      async (url, to) => {
        got.push(url);
        writeFileSync(to, "zstd bytes");
      },
    );
    expect(got).toEqual(["https://cdn.example/x.dem.zst?sig=1"]);
    expect(d.unpack).toHaveBeenCalledWith(
      join(d.tmp, "1-00000000-0000-4000-8000-00000000000a-1-1.dem.zst"),
      "zstd",
      join(d.tmp, "1-00000000-0000-4000-8000-00000000000a.dem"),
    );
    expect(sent).toHaveLength(1);
    expect(existsSync(join(d.tmp, "1-00000000-0000-4000-8000-00000000000a-1-1.dem.zst"))).toBe(
      false,
    );
  });
});
