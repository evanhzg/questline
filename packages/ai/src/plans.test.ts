import { describe, expect, it } from "vitest";
import { AiSettingsError } from "./settings";
import { DEFAULT_AI_PLANS, changeAiPlans, isIsoDate, nextRenewal, readAiPlans } from "./plans";

describe("readAiPlans", () => {
  it("fills anything missing or bad with empty", () => {
    expect(readAiPlans(null)).toEqual(DEFAULT_AI_PLANS);
    const r = readAiPlans({
      claude: { plan: 4, renewsOn: "2026-02-31", cycle: "week", limits: "x" },
    });
    expect(r.claude).toEqual({ plan: "", renewsOn: null, cycle: null, limits: "x" });
    expect(r.gemini).toEqual(DEFAULT_AI_PLANS.gemini);
  });
});

describe("changeAiPlans", () => {
  it("changes only what is named, and trims", () => {
    const a = changeAiPlans(DEFAULT_AI_PLANS, {
      claude: { plan: " Max 5x ", renewsOn: "2026-12-20" },
    });
    expect(a.claude).toMatchObject({ plan: "Max 5x", renewsOn: "2026-12-20", cycle: null });
    expect(a.gemini).toEqual(DEFAULT_AI_PLANS.gemini);
    expect(changeAiPlans(a, { claude: { renewsOn: null } }).claude.renewsOn).toBeNull();
  });
  it("refuses bad input with a reason", () => {
    expect(() => changeAiPlans(DEFAULT_AI_PLANS, { claude: { renewsOn: "20/12/2026" } })).toThrow(
      AiSettingsError,
    );
    expect(() => changeAiPlans(DEFAULT_AI_PLANS, { claude: { plan: "x".repeat(61) } })).toThrow(
      AiSettingsError,
    );
    expect(() => changeAiPlans(DEFAULT_AI_PLANS, { openai: {} } as never)).toThrow(AiSettingsError);
    expect(() => changeAiPlans(DEFAULT_AI_PLANS, { claude: { cycle: "week" as never } })).toThrow(
      AiSettingsError,
    );
  });
});

describe("nextRenewal", () => {
  const e = (renewsOn: string | null, cycle: "month" | "year" | null) => ({
    plan: "",
    renewsOn,
    cycle,
    limits: "",
  });
  it("counts the days to a coming date", () => {
    expect(nextRenewal(e("2026-12-20", null), "2026-12-09")).toEqual({
      date: "2026-12-20",
      days: 11,
    });
    expect(nextRenewal(e(null, "month"), "2026-12-09")).toBeNull();
  });
  it("leaves a past date negative without a cycle, and rolls it with one", () => {
    expect(nextRenewal(e("2026-12-01", null), "2026-12-09")?.days).toBe(-8);
    expect(nextRenewal(e("2026-10-15", "month"), "2026-12-09")).toEqual({
      date: "2026-12-15",
      days: 6,
    });
    expect(nextRenewal(e("2025-12-09", "year"), "2026-12-09")).toEqual({
      date: "2026-12-09",
      days: 0,
    });
  });
  it("keeps the day of the month after a short month", () => {
    expect(nextRenewal(e("2026-01-31", "month"), "2026-02-10")?.date).toBe("2026-02-28");
    expect(nextRenewal(e("2026-01-31", "month"), "2026-03-01")?.date).toBe("2026-03-31");
  });
});

describe("isIsoDate", () => {
  it("accepts real dates only", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-2-9")).toBe(false);
  });
});
