import { describe, expect, it } from "vitest";
import { evolutionDecisionInput, toEvolutionView } from "./evolution";

describe("evolutionDecisionInput", () => {
  it("accepts valid signal decisions and rejects malformed ones", () => {
    expect(evolutionDecisionInput.safeParse({ action: "accept" }).success).toBe(true);
    expect(
      evolutionDecisionInput.safeParse({
        action: "add_goal",
        title: "CS2 FACEIT focus",
        estimateMin: 60,
        priority: 2,
      }).success,
    ).toBe(true);
    expect(evolutionDecisionInput.safeParse({ action: "keep_goals", replan: true }).success).toBe(
      true,
    );
    expect(
      evolutionDecisionInput.safeParse({ action: "reject", reason: "Not right now" }).success,
    ).toBe(true);

    expect(evolutionDecisionInput.safeParse({ action: "accept", estimateMin: 2 }).success).toBe(
      false,
    );
    expect(evolutionDecisionInput.safeParse({ action: "other" }).success).toBe(false);
  });

  it("serializes pending evolution proposals cleanly", () => {
    const view = toEvolutionView({
      id: "p1",
      createdAt: new Date("2026-12-11T03:15:00Z"),
      signal: "fatigue",
      title: "Fatigue signals in your week",
      reason: "Shorter sessions and skips",
      evidence: {
        summary: "summary",
        metrics: [{ label: "Skipped", value: "3 / 5" }],
        windowDays: 7,
        subjectKey: "fatigue:planner",
      },
      action: {
        op: "tune_planner",
        before: { mode: "focus" },
        after: { mode: "spread" },
      },
    });
    expect(view.createdAt).toBe("2026-12-11T03:15:00.000Z");
    expect(view.signal).toBe("fatigue");
  });
});
