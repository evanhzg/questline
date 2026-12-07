import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { line, readUsage, sameReading, toIso } from "./questline-statusline.mjs";

const payload = {
  model: { display_name: "Sonnet 5.5" },
  rate_limits: {
    five_hour: { used_percentage: 12.4, resets_at: 1796414400 },
    seven_day: { used_percentage: 55.2, resets_at: "2026-12-09T17:00:00Z" },
  },
};

describe("status line", () => {
  it("reads epoch seconds, milliseconds and ISO times", () => {
    expect(toIso(1796414400)).toBe("2026-12-04T20:00:00.000Z");
    expect(toIso(1796414400000)).toBe("2026-12-04T20:00:00.000Z");
    expect(toIso("2026-12-09T17:00:00Z")).toBe("2026-12-09T17:00:00.000Z");
    expect(toIso("soon")).toBeNull();
    expect(toIso(undefined)).toBeNull();
  });

  it("returns null until the session has rate limits", () => {
    expect(readUsage({ model: { display_name: "x" } })).toBeNull();
    expect(
      readUsage({ rate_limits: { five_hour: { used_percentage: 1, resets_at: 1 } } }),
    ).toBeNull();
    expect(readUsage(null)).toBeNull();
  });

  it("builds the reading and the line", () => {
    const u = readUsage(payload);
    expect(u).toEqual({
      fiveHourPct: 12.4,
      fiveHourResetsAt: "2026-12-04T20:00:00.000Z",
      weekPct: 55.2,
      weekResetsAt: "2026-12-09T17:00:00.000Z",
    });
    expect(line(payload, u)).toBe("Sonnet 5.5 | 5h 12% | week 55%");
    expect(line({}, null)).toBe("Claude");
  });

  it("prints a line and logs locally when run, even with no server", () => {
    const home = mkdtempSync(join(tmpdir(), "ql-"));
    const script = fileURLToPath(new URL("./questline-statusline.mjs", import.meta.url));
    const run = spawnSync("node", [script], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: { PATH: process.env.PATH, QUESTLINE_HOME: home },
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe("Sonnet 5.5 | 5h 12% | week 55%");
    expect(readFileSync(join(home, "usage.jsonl"), "utf8")).toContain('"weekPct":55.2');
  });

  it("logs a repeated reading once and a changed one again", () => {
    const home = mkdtempSync(join(tmpdir(), "ql-"));
    const script = fileURLToPath(new URL("./questline-statusline.mjs", import.meta.url));
    const run = (p) =>
      spawnSync("node", [script], {
        input: JSON.stringify(p),
        encoding: "utf8",
        env: { PATH: process.env.PATH, QUESTLINE_HOME: home },
      });
    const lines = () => readFileSync(join(home, "usage.jsonl"), "utf8").trim().split("\n");
    run(payload);
    run(payload);
    expect(lines()).toHaveLength(1);
    run({
      ...payload,
      rate_limits: {
        ...payload.rate_limits,
        five_hour: { ...payload.rate_limits.five_hour, used_percentage: 13 },
      },
    });
    expect(lines()).toHaveLength(2);
  });

  it("compares readings by their numbers", () => {
    const a = readUsage(payload);
    expect(sameReading(a, { ...a })).toBe(true);
    expect(sameReading(a, { ...a, weekPct: 56 })).toBe(false);
    expect(sameReading(null, a)).toBe(false);
  });
});
