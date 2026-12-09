import { fileURLToPath } from "node:url";
import { cpSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dashUuid, parseTeamProgress } from "./progress";
import { pickTeam, readTeams, syncOnce, teamsDir, type SyncState } from "./watch";

const world = fileURLToPath(new URL("./fixtures/world", import.meta.url));

describe("parseTeamProgress", () => {
  it("reads the team and what it completed, keeping only ids", () => {
    const text = `{ uuid: "bc6e8ba8cdca4de89166ede559a83087" name: "P#1" started: { A: 1L } completed: { 3bc0a50886a3222b: 1L, nonsense: 2L, 0000000000000001: 3L } }`;
    expect(parseTeamProgress(text)).toEqual({
      uuid: "bc6e8ba8-cdca-4de8-9166-ede559a83087",
      name: "P#1",
      completed: ["0000000000000001", "3BC0A50886A3222B"],
      started: 1,
    });
  });
  it("copes with a team that has nothing yet", () => {
    expect(parseTeamProgress(`{ version: 1 }`)).toMatchObject({
      completed: [],
      started: 0,
      name: "",
    });
  });
  it("dashes a bare uuid", () => {
    expect(dashUuid("BC6E8BA8CDCA4DE89166EDE559A83087")).toBe(
      "bc6e8ba8-cdca-4de8-9166-ede559a83087",
    );
    expect(dashUuid("not a uuid")).toBe("not a uuid");
  });
});

describe("the watcher", () => {
  it("finds the team files from the world, the instance or the folder", () => {
    expect(teamsDir(join(world, "ftbquests"))).toBe(join(world, "ftbquests"));
    expect(teamsDir(world)).toBe(join(world, "ftbquests"));
    expect(() => teamsDir(join(world, "nope"))).toThrow(/No FTB Quests progress/);
  });
  it("lists the teams and picks one by id or by a name that fits only one", () => {
    const teams = readTeams(world);
    expect(teams.map((t) => t.name).sort()).toEqual(["Player#bc6e8ba8", "TEAM#ea0b91a6"]);
    expect(pickTeam(teams, "BC6E8BA8CDCA4DE89166EDE559A83087")?.name).toBe("Player#bc6e8ba8");
    expect(pickTeam(teams, "player")?.uuid).toBe("bc6e8ba8-cdca-4de8-9166-ede559a83087");
    expect(pickTeam(teams, "#")).toBeUndefined(); // fits both
    expect(pickTeam(teams, "")).toBeUndefined();
  });

  const copy = () => {
    const dir = mkdtempSync(join(tmpdir(), "mcw-"));
    cpSync(world, dir, { recursive: true });
    return dir;
  };
  const answer = (status = 201) => {
    const calls: { url: string; auth: string | null; body: { team: string; done: string[] } }[] =
      [];
    const f = (async (url: URL, init: RequestInit) => {
      calls.push({
        url: String(url),
        auth: new Headers(init.headers).get("authorization"),
        body: JSON.parse(String(init.body)),
      });
      return new Response(JSON.stringify({ marked: 2 }), { status });
    }) as unknown as typeof fetch;
    return { calls, f };
  };

  it("posts the completed quests, once, and again only when they change", async () => {
    const dir = copy();
    try {
      const { calls, f } = answer();
      const o = { dir, team: "player", url: "https://q.example", token: "qld_x", fetch: f };
      const state: SyncState = { mtimeMs: 0, sent: "" };
      expect(await syncOnce(o, state)).toEqual({ sent: true, completed: 3, marked: 2 });
      expect(calls[0]).toMatchObject({
        url: "https://q.example/api/minecraft/progress",
        auth: "Bearer qld_x",
        body: { team: "bc6e8ba8-cdca-4de8-9166-ede559a83087" },
      });
      expect(calls[0]!.body.done).toEqual([
        "270BEFADE842144B",
        "33218EFDD498E9DB",
        "3BC0A50886A3222B",
      ]);
      expect(await syncOnce(o, state)).toEqual({ sent: false, reason: "unchanged" });

      // The file is touched but nothing new was completed: no call.
      const file = join(dir, "ftbquests", "bc6e8ba8-cdca-4de8-9166-ede559a83087.snbt");
      utimesSync(file, new Date(), new Date(Date.now() + 5000));
      expect(await syncOnce(o, state)).toEqual({ sent: false, reason: "unchanged" });
      expect(calls).toHaveLength(1);

      // A quest completes.
      writeFileSync(
        file,
        `{ uuid: "bc6e8ba8cdca4de89166ede559a83087" name: "Player#bc6e8ba8" completed: { 3BC0A50886A3222B: 1L, 0000000000000009: 1L } }`,
      );
      utimesSync(file, new Date(), new Date(Date.now() + 9000));
      expect((await syncOnce(o, state)).sent).toBe(true);
      expect(calls).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps its state when the server refuses, so the next look tries again", async () => {
    const dir = copy();
    try {
      const refuse = answer(500);
      const o = { dir, team: "player", url: "https://q.example", token: "t", fetch: refuse.f };
      const state: SyncState = { mtimeMs: 0, sent: "" };
      await expect(syncOnce(o, state)).rejects.toThrow("Questline answered 500");
      expect(state).toEqual({ mtimeMs: 0, sent: "" });
      const ok = answer();
      expect((await syncOnce({ ...o, fetch: ok.f }, state)).sent).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says when no single team matches", async () => {
    const r = await syncOnce(
      { dir: world, team: "#", url: "https://q.example", token: "t" },
      { mtimeMs: 0, sent: "" },
    );
    expect(r).toEqual({ sent: false, reason: "missing" });
  });
});
