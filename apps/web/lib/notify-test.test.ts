import { describe, expect, it } from "vitest";
import { TEST_PREFIX, testQuests } from "./notify-test";

describe("testQuests", () => {
  it("gives each quest a goal, criterion and check-in, marked as test", () => {
    for (const q of testQuests(["mw4", "cs2", "minecraft"], 3)) {
      expect(q.title.startsWith(TEST_PREFIX)).toBe(true);
      expect(q.goal.length).toBeGreaterThan(5);
      expect(q.successCriterion).not.toBe("");
      expect(q.checkIn.endsWith("?")).toBe(true);
    }
  });
  it("stays on the games given and does not repeat a template early", () => {
    const qs = testQuests(["cs2"], 2, () => 0.3);
    expect(qs.every((q) => q.gameKey === "cs2")).toBe(true);
    expect(new Set(qs.map((q) => q.title)).size).toBe(2);
  });
  it("falls back to a generic quest for a game with no templates", () => {
    expect(testQuests(["unknown"], 1)[0]!.gameKey).toBeNull();
  });
});
