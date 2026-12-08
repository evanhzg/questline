import { describe, expect, it } from "vitest";
import { completion } from "./completion";
import { LINES } from "./data";

const all = Object.fromEntries(LINES.map((l) => [l.id, l.target]));

describe("completion", () => {
  it("is 0 with nothing and 100 with every target met", () => {
    expect(completion({}).percent).toBe(0);
    const full = completion(all);
    expect(full.percent).toBe(100);
    expect(full.lines.every((l) => l.done)).toBe(true);
    expect(full.groups).toEqual({
      "story-tasks": { points: 77, max: 77 },
      exploration: { points: 20, max: 20 },
      discovery: { points: 3, max: 3 },
    });
  });

  it("counts the story only once it is done, and other lines in part", () => {
    expect(completion({ story: 0 }).percent).toBe(0);
    expect(completion({ story: 1 }).percent).toBe(50);
    // 50 of 100 flamingos is half of its 1 point.
    expect(completion({ "cocaine-flamingos": 50 }).percent).toBe(0.5);
    // Going past the target earns nothing more.
    expect(completion({ "cocaine-flamingos": 125 }).percent).toBe(1);
    expect(completion({ "narcotics-fenced": 50_000 }).percent).toBe(1);
  });

  it("never shows 100 before every line is done", () => {
    const almost = { ...all, "basketball-hoops": 89 };
    expect(completion(almost).percent).toBeLessThan(100);
  });
});
