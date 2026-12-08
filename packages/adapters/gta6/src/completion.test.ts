import { describe, expect, it } from "vitest";
import { completion, earnedTrophies } from "./completion";
import { LINES, TROPHIES } from "./data";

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

describe("earned trophies", () => {
  it("is empty with nothing, and keeps what was marked by hand", () => {
    expect(earnedTrophies({}).size).toBe(0);
    expect([...earnedTrophies({}, ["ten-pin"])]).toEqual(["ten-pin"]);
  });

  it("follows a shared counter at the trophy's own target", () => {
    expect(earnedTrophies({ stunts: 249 }).has("cunning-stunts")).toBe(false);
    expect(earnedTrophies({ stunts: 250 }).has("cunning-stunts")).toBe(true);
  });

  it("waits for a mark when a mission follows the counter", () => {
    expect(earnedTrophies({ "kenton-sets": 7 }).has("this-was-no-boat-accident")).toBe(false);
  });

  it("gives every story trophy once the story is done", () => {
    const earned = earnedTrophies({ story: 1 });
    expect(earned.size).toBe(TROPHIES.filter((t) => t.chapter).length);
    expect(earned.has("you-gotta-know-when-to-get-off")).toBe(true);
  });

  it("gives A Long Road at 100%, and the Platinum with the other 54", () => {
    const full = earnedTrophies(all);
    expect(full.has("a-long-road")).toBe(true);
    expect(full.has("vice-got-a-price")).toBe(false);
    const rest = TROPHIES.map((t) => t.id).filter((id) => id !== "vice-got-a-price");
    expect(earnedTrophies({}, rest).has("vice-got-a-price")).toBe(true);
  });
});
