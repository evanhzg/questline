import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config";
import { steamFolders, Watcher } from "./watch";

describe("steamFolders", () => {
  it("finds each game's screenshot folder, for every Steam user", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-steam-"));
    const shots = (user: string, app: string) => {
      const p = join(root, "userdata", user, "760", "remote", app, "screenshots");
      mkdirSync(p, { recursive: true });
      return p;
    };
    const a = shots("111", "1938090");
    const b = shots("222", "730");
    mkdirSync(join(root, "userdata", "333", "760", "remote", "440"), { recursive: true }); // no shots yet
    expect(steamFolders(root).sort()).toEqual([a, b].sort());
    expect(steamFolders(root, ["730"])).toEqual([b]);
    expect(steamFolders(join(root, "missing"))).toEqual([]);
  });
});

describe("Watcher", () => {
  it("skips screenshots that were already there, and reads a new one once its size holds", () => {
    const folder = mkdtempSync(join(tmpdir(), "ql-watch-"));
    writeFileSync(join(folder, "old.jpg"), "old");
    const found: string[] = [];
    const w = new Watcher(
      () => [folder],
      (p) => found.push(p),
      60_000,
    );
    w.start();
    w.stop();

    const fresh = join(folder, "new.jpg");
    writeFileSync(fresh, "part");
    writeFileSync(join(folder, "notes.txt"), "not an image");
    w.tick();
    expect(found).toEqual([]); // first sight
    appendFileSync(fresh, " more");
    w.tick();
    expect(found).toEqual([]); // still being written
    w.tick();
    expect(found).toEqual([fresh]);
    w.tick();
    expect(found).toEqual([fresh]);
  });

  it("reads everything in a folder that appears later", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-watch-"));
    const later = join(root, "screenshots");
    const found: string[] = [];
    const w = new Watcher(
      () => [later],
      (p) => found.push(p),
      60_000,
    );
    w.start();
    w.stop();
    mkdirSync(later);
    writeFileSync(join(later, "first.jpg"), "x");
    w.tick();
    w.tick();
    expect(found).toEqual([join(later, "first.jpg")]);
  });
});

describe("loadConfig", () => {
  it("reads the environment, with a hotkey and a local folder by default", () => {
    const c = loadConfig({
      QUESTLINE_URL: "https://q.example/",
      QUESTLINE_SCREENSHOTS: "D:\\a; D:\\b",
    });
    expect(c.url).toBe("https://q.example");
    expect(c.token).toBeUndefined();
    expect(c.hotkey).toBe("Ctrl+F12");
    expect(c.folders).toEqual(["D:\\a", "D:\\b"]);
    expect(loadConfig({ QUESTLINE_OCR_HOTKEY: "" }).hotkey).toBe("");
  });
});
