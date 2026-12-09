import { describe, expect, it } from "vitest";
import {
  checkPrefs,
  DEFAULT_PREFS,
  formatDay,
  formatMinutes,
  PrefsError,
  readPrefs,
} from "./prefs";

describe("preferences", () => {
  it("reads nothing as the defaults", () => {
    expect(readPrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({})).toEqual(DEFAULT_PREFS);
    expect(readPrefs([1])).toEqual(DEFAULT_PREFS);
  });

  it("keeps good fields and drops bad ones, field by field", () => {
    expect(
      readPrefs({ theme: "parchment", startPage: "/evil", clock: "12h", hiddenGames: ["nope"] }),
    ).toEqual({ ...DEFAULT_PREFS, theme: "parchment", clock: "12h" });
  });

  it("refuses a start page that is a hidden game, and dedupes hidden games", () => {
    expect(() =>
      checkPrefs({ ...DEFAULT_PREFS, startPage: "/gta6", hiddenGames: ["gta6"] }),
    ).toThrow(PrefsError);
    expect(checkPrefs({ ...DEFAULT_PREFS, hiddenGames: ["mw4", "mw4"] }).hiddenGames).toEqual([
      "mw4",
    ]);
  });

  it("formats clocks and dates", () => {
    expect(formatMinutes(0, "12h")).toBe("12:00 am");
    expect(formatMinutes(13 * 60 + 5, "12h")).toBe("1:05 pm");
    expect(formatMinutes(13 * 60 + 5, "24h")).toBe("13:05");
    expect(formatDay("2026-12-09", "dmy")).toBe("09/12/2026");
    expect(formatDay("2026-12-09", "mdy")).toBe("12/09/2026");
    expect(formatDay("2026-12-09", "ymd")).toBe("2026-12-09");
  });
});
