import { describe, expect, it } from "vitest";
import { CLASSES, COMPLETIONIST, MASTERY, MODES, PRESTIGE, WEAPONS } from "./data";
import { targetOf } from "./graph";

describe("mw4 camo data", () => {
  it("has the 37 launch weapons in their 9 classes", () => {
    expect(WEAPONS).toHaveLength(37);
    const count = (c: string) => WEAPONS.filter((w) => w.class === c).length;
    expect(Object.fromEntries(Object.keys(CLASSES).map((c) => [c, count(c)]))).toEqual({
      "assault-rifle": 9,
      smg: 6,
      sniper: 3,
      shotgun: 3,
      lmg: 3,
      "marksman-rifle": 3,
      pistol: 4,
      launcher: 4,
      melee: 2,
    });
    expect(new Set(WEAPONS.map((w) => w.id)).size).toBe(37);
    expect(new Set(WEAPONS.map((w) => w.name)).size).toBe(37);
  });

  it.each(WEAPONS.map((w) => [w.name, w] as const))("%s has a full ladder", (_, w) => {
    expect(w.military).toHaveLength(8);
    w.military.forEach((level, i) => {
      if (i > 0) expect(level).toBeGreaterThan(w.military[i - 1]!);
    });
    expect(w.special).toHaveLength(3);
    expect(new Set(w.special.map((s) => s.name)).size).toBe(3);
    for (const s of w.special) for (const m of MODES) expect(targetOf(s[m])).toBeGreaterThan(0);
    expect(w.source.url).toMatch(/^https:\/\/codmunity\.gg\//);
  });

  it("gives every class a Gold, Platinum and Harmonic Break in each mode", () => {
    for (const c of Object.values(COMPLETIONIST)) {
      for (const step of [c.gold, c.platinum, c.harmonicBreak]) {
        for (const m of MODES) expect(targetOf(step[m])).toBeGreaterThan(0);
      }
    }
    expect(COMPLETIONIST.launcher.gold.dmz).toBe("50 kills in a single match");
  });

  it("has 6 Mastery camos (3 Multiplayer, 3 DMZ) and a 4-step Prestige track", () => {
    expect(MASTERY.filter((m) => m.mode === "mp")).toHaveLength(3);
    expect(MASTERY.filter((m) => m.mode === "dmz")).toHaveLength(3);
    expect(PRESTIGE.map((p) => p.name)).toEqual([
      "Pyroclast",
      "Pyroclast Terminus",
      "Pyroclast Scatter",
      "Pyroclast Cascade",
    ]);
  });
});

describe("challenge targets", () => {
  it("counts repeats, single-match feats and plain counts", () => {
    expect(targetOf("2 kills without reloading, 10 times")).toBe(10);
    expect(targetOf("10 kills in a match, 7 times")).toBe(7);
    expect(targetOf("15 kills in a single match")).toBe(1);
    expect(targetOf("75 longshot kills")).toBe(75);
    expect(targetOf("2500 Tier 3+ enemy kills")).toBe(2500);
    expect(() => targetOf("no number")).toThrow();
  });
});
