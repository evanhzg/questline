import { describe, expect, it } from "vitest";
import { checkSettings, DEFAULT_SETTINGS, readSettings, SettingsError } from "./settings";

describe("planner settings", () => {
  it("reads nothing as the defaults", () => {
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(readSettings("nope")).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps good fields and drops bad ones, field by field", () => {
    const s = readSettings({
      playFromMin: 600,
      playToMin: 1380,
      mode: "spread",
      breakMin: 7,
      maxPerDayMin: null,
    });
    expect(s).toMatchObject({
      playFromMin: 600,
      playToMin: 1380,
      mode: "spread",
      maxPerDayMin: null,
    });
    expect(s.breakMin).toBe(DEFAULT_SETTINGS.breakMin);
  });

  it("refuses settings that cannot plan", () => {
    const bad = [
      { playFromMin: 1380, playToMin: 600 },
      { playFromMin: 615 },
      { playDays: [true, true] },
      { maxPerDayMin: 0 },
      { breakAfterMin: 60, minBlockMin: 90 },
      { breakMin: 300 },
      { mode: "random" },
    ];
    for (const b of bad) {
      expect(() => checkSettings({ ...DEFAULT_SETTINGS, ...b } as never)).toThrow(SettingsError);
    }
    expect(
      checkSettings({ ...DEFAULT_SETTINGS, capPerGameMin: null, playToMin: 1440 }),
    ).toMatchObject({
      capPerGameMin: null,
      playToMin: 1440,
    });
  });
});
