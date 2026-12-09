import { describe, expect, it } from "vitest";
import { icsFold, planToIcs } from "./feed";
import { parseCalendar } from "./ics";

const now = new Date("2026-12-09T12:00:00Z");
const block = (id: string, extra = {}) => ({
  id,
  startsAt: new Date("2026-12-10T18:30:00Z"),
  endsAt: new Date("2026-12-10T19:30:00Z"),
  kind: "COD MW4",
  ...extra,
});

describe("plan feed", () => {
  it("writes a calendar that our own reader takes back", () => {
    const ics = planToIcs(
      [block("b1", { goal: "Gold on the SMG, 12 left; go", successCriterion: "12 longshots" })],
      now,
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261210T183000Z");
    expect(ics).toContain("DESCRIPTION:Gold on the SMG\\, 12 left\\; go\\nDone when: 12 longshots");
    const parsed = parseCalendar(ics, {
      tz: "UTC",
      from: new Date("2026-12-01"),
      to: new Date("2027-01-01"),
    });
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0]!.title).toBe("COD MW4");
  });

  it("leaves out skipped blocks, and an empty plan is still a calendar", () => {
    const ics = planToIcs([block("b1", { status: "SKIPPED" })], now);
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("folds long lines at 75 octets without cutting a character", () => {
    const folded = icsFold("SUMMARY:" + "é".repeat(100));
    for (const line of folded.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "é".repeat(100));
  });
});
