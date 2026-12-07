import { describe, expect, it } from "vitest";
import career from "./fixtures/career-calling-cards.json";
import { normalize, readScreen, type OcrBox, type OcrCounter, type OcrScreen } from "./screen";

const line = (text: string, x: number, y: number, h = 18): OcrBox => ({
  text,
  x,
  y,
  w: text.length * 10,
  h,
});
const counter = (text: string, x: number, y: number, sure = true): OcrCounter => ({
  text,
  x,
  y,
  w: 30,
  h: 16,
  conf: sure ? 90 : 50,
  sure,
});
const screen = (lines: OcrBox[], counters: OcrCounter[] = []): OcrScreen => ({
  width: 1920,
  height: 1080,
  lines,
  counters,
});

// A Gunsmith camo screen as we expect it: the weapon as a title, camo names with their counter below.
// No real one was available when this was written; tune these on the owner's screenshots.
const han86 = (...rest: OcrBox[]) => [
  line("GUNSMITH / CAMO", 100, 30),
  line("HAN 86", 100, 60, 40),
  ...rest,
];

describe("normalize", () => {
  it("reads slashed zeros as zeros and keeps letters and digits", () => {
    expect(normalize("WZ.55 Striga")).toBe("WZ 55 STRIGA");
    expect(normalize("Ø/6")).toBe("0 6");
  });
});

describe("readScreen", () => {
  it("ignores a real MW4 screen that is not about a weapon", () => {
    // Read from a Career > Challenges screenshot by the desktop agent (Windows OCR and Tesseract).
    expect(readScreen(career as OcrScreen)).toBeNull();
  });

  it("pairs each camo with the counter under it, and tells the mode from the target", () => {
    const r = readScreen(
      screen(han86(line("SMOKE", 1300, 300), line("STORMWAVE", 1300, 500)), [
        counter("12/20", 1500, 330),
        counter("125/125", 1500, 530),
      ]),
    );
    expect(r?.weapon).toBe("han-86");
    expect(r?.fields).toEqual([
      expect.objectContaining({
        ref: "mw4:han-86:smoke",
        mode: "mp",
        count: 12,
        target: 20,
        sure: true,
      }),
      expect.objectContaining({
        ref: "mw4:han-86:stormwave",
        mode: "dmz",
        count: 125,
        done: true,
        sure: true,
      }),
    ]);
    expect(r?.fields[0]).not.toHaveProperty("done");
  });

  it("marks a camo shown as complete, and Military camos from the weapon level", () => {
    const r = readScreen(
      screen(
        han86(
          line("GOLD", 1300, 300),
          line("COMPLETE", 1300, 325),
          line("WEAPON LEVEL 30", 100, 110),
        ),
      ),
    );
    expect(r?.fields).toEqual([
      expect.objectContaining({ ref: "mw4:han-86:gold", done: true, sure: true }),
      // Han 86 Military camos open at levels 10, 18, 25, 34...
      expect.objectContaining({ ref: "mw4:han-86:military-3", done: true, sure: true }),
    ]);
  });

  it("leaves a level without 'weapon' unsure: it may be the player's", () => {
    const r = readScreen(screen(han86(line("LEVEL 12", 100, 110))));
    expect(r?.fields).toEqual([
      expect.objectContaining({ ref: "mw4:han-86:military-1", sure: false }),
    ]);
  });

  it("is unsure of the mode when every mode counts to the same number, unless the screen names one", () => {
    const gold = [line("GOLD", 1300, 300)];
    const unsure = readScreen(screen(han86(...gold), [counter("0/1", 1500, 330)]));
    expect(unsure?.fields).toEqual([
      expect.objectContaining({ ref: "mw4:han-86:gold", mode: "mp", count: 0, sure: false }),
    ]);
    const named = readScreen(
      screen(han86(...gold, line("WARZONE", 800, 30)), [counter("0/1", 1500, 330)]),
    );
    expect(named?.fields).toEqual([expect.objectContaining({ mode: "wz", sure: true })]);
  });

  it("notes a target the pack does not know instead of guessing", () => {
    const r = readScreen(screen(han86(line("SMOKE", 1300, 300)), [counter("3/30", 1500, 330)]));
    expect(r?.fields).toEqual([]);
    expect(r?.notes[0]).toMatch(/Smoke: the screen counts to 30/);
  });

  it("finds a camo from its challenge text when its name is not read", () => {
    const r = readScreen(
      screen(han86(line("Get 125 Kills with a Silencer", 1300, 300)), [
        counter("40/125", 1500, 330),
      ]),
    );
    expect(r?.fields).toEqual([
      expect.objectContaining({ ref: "mw4:han-86:stormwave", mode: "dmz", count: 40, sure: true }),
    ]);
  });

  it("passes on an unsure counter as unsure", () => {
    const r = readScreen(
      screen(han86(line("SMOKE", 1300, 300)), [counter("12/20", 1500, 330, false)]),
    );
    expect(r?.fields[0]?.sure).toBe(false);
  });

  it("forgives one wrong letter in a weapon name", () => {
    const r = readScreen(
      screen([line("HAN 8G", 100, 60, 40), line("SMOKE", 1300, 300)], [counter("1/20", 1500, 330)]),
    );
    expect(r?.weapon).toBe("han-86");
  });

  it("does not pair a counter with a camo far away", () => {
    const r = readScreen(screen(han86(line("SMOKE", 100, 300)), [counter("1/20", 1800, 1000)]));
    expect(r).toBeNull();
  });
});
