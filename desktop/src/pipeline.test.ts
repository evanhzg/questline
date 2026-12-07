import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import career from "../../packages/adapters/mw4/src/fixtures/career-calling-cards.json";
import { Pipeline, screenBody, type Deps, type ReadOutput } from "./pipeline";

const dir = mkdtempSync(join(tmpdir(), "ql-pipeline-"));
let n = 0;
/** A file with unique bytes, standing for one screenshot. */
const shot = () => {
  const p = join(dir, `shot-${++n}.png`);
  writeFileSync(p, `image ${n}`);
  return p;
};

const box = (text: string, x: number, y: number, h = 18) => ({ text, x, y, w: 100, h });
const han86: ReadOutput = {
  width: 1920,
  height: 1080,
  language: "en-GB",
  tesseract: true,
  lines: [box("HAN 86", 100, 60, 40), box("SMOKE", 1300, 300)],
  counters: [{ ...box("12/20", 1500, 330), conf: 91, sure: true }],
};

const deps = (over: Partial<Deps> = {}): Deps => ({
  read: vi.fn(async () => han86),
  send: vi.fn(async () => ({ ok: true as const, created: true })),
  notify: vi.fn(async () => {}),
  log: vi.fn(async () => {}),
  ...over,
});

describe("screenBody", () => {
  it("keeps only what the server takes, in range", () => {
    const body = screenBody({
      ...han86,
      lines: [{ text: "x".repeat(400), x: -3, y: 1.6, w: 10, h: 10 }],
      counters: [{ ...box("1/2", 0, 0), conf: 140, sure: true }],
    });
    expect(body).not.toHaveProperty("language");
    expect(body).not.toHaveProperty("tesseract");
    expect(body.lines[0]).toEqual({ text: "x".repeat(300), x: 0, y: 2, w: 10, h: 10 });
    expect(body.counters[0]?.conf).toBe(100);
  });
});

describe("Pipeline", () => {
  it("sends a camo screen's text, never the image, and says so", async () => {
    const d = deps();
    const o = await new Pipeline(d).handle(shot(), "steam");
    expect(o).toMatchObject({ kind: "sent", created: true });
    const body = vi.mocked(d.send!).mock.calls[0]![0];
    expect(body).toMatchObject({ game: "mw4", source: "steam" });
    expect(body.imageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(body.screen).sort()).toEqual(["counters", "height", "lines", "width"]);
    expect(d.notify).toHaveBeenCalledWith("Han 86: 1 field", expect.any(String));
  });

  it("keeps other screens to itself", async () => {
    const d = deps({ read: async () => career as ReadOutput });
    expect(await new Pipeline(d).handle(shot(), "hotkey")).toEqual({ kind: "other" });
    expect(d.send).not.toHaveBeenCalled();
    expect(d.notify).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledOnce();
  });

  it("reads the same image once", async () => {
    const d = deps();
    const p = new Pipeline(d);
    const file = shot();
    await p.handle(file, "steam");
    expect(await p.handle(file, "hotkey")).toEqual({ kind: "seen" });
    expect(d.read).toHaveBeenCalledOnce();
  });

  it("stays local without an address or token", async () => {
    const d = deps({ send: undefined });
    expect(await new Pipeline(d).handle(shot(), "steam")).toMatchObject({ kind: "local" });
    expect(d.notify).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/QUESTLINE_URL/),
    );
  });

  it("without Tesseract, a weapon name alone is not a reading", async () => {
    const d = deps({
      send: undefined,
      read: async () => ({ ...han86, counters: [], tesseract: false }),
    });
    // Without counters nothing pairs up, so a weapon alone is not a reading.
    expect(await new Pipeline(d).handle(shot(), "steam")).toEqual({ kind: "other" });
  });

  it("reports a refused send in the notification", async () => {
    const d = deps({
      send: async () => ({ ok: false as const, error: "Questline refused the device token." }),
    });
    expect(await new Pipeline(d).handle(shot(), "steam")).toMatchObject({ kind: "failed" });
    expect(d.notify).toHaveBeenCalledWith(
      "Han 86: not sent",
      "Questline refused the device token.",
    );
  });

  it("reads screens one at a time, in order", async () => {
    const order: string[] = [];
    const d = deps({
      read: async (f) => {
        order.push(`start ${f}`);
        await new Promise((r) => setTimeout(r, 5));
        order.push(`end ${f}`);
        return han86;
      },
    });
    const p = new Pipeline(d);
    const [a, b] = [shot(), shot()];
    await Promise.all([p.add(a, "steam"), p.add(b, "steam")]);
    expect(order).toEqual([`start ${a}`, `end ${a}`, `start ${b}`, `end ${b}`]);
  });
});
