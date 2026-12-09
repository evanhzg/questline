import { describe, expect, it } from "vitest";
import { DEFAULT_AI_PLANS } from "@questline/ai";
import { planView, todayIn } from "./aiPlans";

describe("the AI subscriptions view", () => {
  it("reads today in the account's zone", () => {
    const now = new Date("2026-12-09T23:30:00Z");
    expect(todayIn("Europe/Paris", now)).toBe("2026-12-10");
    expect(todayIn("America/New_York", now)).toBe("2026-12-09");
    expect(todayIn("Not/AZone", now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("counts days to each renewal", () => {
    const plans = {
      ...DEFAULT_AI_PLANS,
      claude: { plan: "Max", renewsOn: "2026-12-20", cycle: null, limits: "" },
    };
    const v = planView(plans, "Europe/Paris", new Date("2026-12-09T12:00:00Z"));
    expect(v.renewals.claude).toEqual({ date: "2026-12-20", days: 11 });
    expect(v.renewals.gemini).toBeNull();
  });
});
