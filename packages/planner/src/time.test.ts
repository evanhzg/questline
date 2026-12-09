import { describe, expect, it } from "vitest";
import {
  addDays,
  atMinute,
  dayIn,
  fromWallClock,
  hhmm,
  isDay,
  isTimeZone,
  mondayOf,
  offsetMinutes,
  weekday,
} from "./time";

const PARIS = "Europe/Paris";
const at = (s: string) => new Date(s).toISOString();
const wall = (y: number, mo: number, d: number, h: number, mi = 0) =>
  ({ year: y, month: mo, day: d, hour: h, minute: mi, second: 0 }) as const;

describe("time zones", () => {
  it("knows real zones only", () => {
    expect(isTimeZone(PARIS)).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });

  it("reads Paris in winter and in summer", () => {
    expect(offsetMinutes(new Date("2026-12-14T12:00:00Z"), PARIS)).toBe(60);
    expect(offsetMinutes(new Date("2026-07-14T12:00:00Z"), PARIS)).toBe(120);
    expect(fromWallClock(wall(2026, 12, 14, 19), PARIS).toISOString()).toBe(
      at("2026-12-14T18:00:00Z"),
    );
    expect(fromWallClock(wall(2026, 7, 14, 19), PARIS).toISOString()).toBe(
      at("2026-07-14T17:00:00Z"),
    );
  });

  it("puts a time in the spring-forward gap just after it", () => {
    // 2026-03-29: Paris goes from 02:00 to 03:00; 02:30 never happens.
    expect(fromWallClock(wall(2026, 3, 29, 2, 30), PARIS).toISOString()).toBe(
      at("2026-03-29T01:30:00Z"),
    );
  });

  it("takes the first of the two times in the autumn overlap", () => {
    // 2026-10-25: 02:30 happens twice in Paris, at 00:30 and 01:30 UTC.
    expect(fromWallClock(wall(2026, 10, 25, 2, 30), PARIS).toISOString()).toBe(
      at("2026-10-25T00:30:00Z"),
    );
  });

  it("gives the day a clock shows", () => {
    expect(dayIn(new Date("2026-12-14T23:30:00Z"), PARIS)).toBe("2026-12-15");
    expect(dayIn(new Date("2026-12-14T23:30:00Z"), "America/New_York")).toBe("2026-12-14");
  });

  it("counts 23 hours on the day the clocks go forward", () => {
    const start = atMinute("2026-03-29", 0, PARIS).getTime();
    const end = atMinute("2026-03-29", 1440, PARIS).getTime();
    expect((end - start) / 3_600_000).toBe(23);
  });
});

describe("days", () => {
  it("checks dates", () => {
    expect(isDay("2026-12-09")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-1-09")).toBe(false);
  });

  it("adds days across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("starts weeks on Monday", () => {
    expect(weekday("2026-12-14")).toBe(0);
    expect(weekday("2026-12-13")).toBe(6);
    expect(mondayOf("2026-12-09")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
  });

  it("writes times as HH:MM", () => {
    expect(hhmm(0)).toBe("00:00");
    expect(hhmm(19 * 60 + 30)).toBe("19:30");
    expect(hhmm(1440)).toBe("24:00");
  });
});
