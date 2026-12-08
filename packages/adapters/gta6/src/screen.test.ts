import { describe, expect, it } from "vitest";
import drawnStats from "./fixtures/drawn-stats.json";
import lockedPhoto from "./fixtures/photo-stats-locked.json";
import { ref } from "./graph";
import { parseNumber, parseValue, readScreen, type OcrBox, type OcrScreen } from "./screen";

// What tesseract.js 7 read, with the browser's settings (grey, inverted, sparse text, lines cut at
// wide gaps), on two images: a GTA-style Progress / Stats page drawn for the test, and the one real
// photo of the game's Progress / Stats page found online, with 100% Completion still locked.
describe("Tesseract's own output", () => {
  it("reads every line of the drawn page, sure, with the overall figure", () => {
    const r = readScreen(drawnStats)!;
    expect(r.subject).toBe("Progress / Stats");
    expect(r.fields.map((f) => [f.ref, f.count ?? f.done, f.sure])).toEqual([
      [ref.line("story"), true, true],
      [ref.line("gang-operations"), 12, true],
      [ref.line("narcotics-fenced"), 45_000, true],
      [ref.line("stunts"), 120, true],
      [ref.line("cocaine-flamingos"), 87, true],
      [ref.line("vehicles-discovered"), 121, true],
      [ref.line("magazines-books-comics"), 30, true],
    ]);
    expect(r.notes).toEqual(["The game shows 57.6% overall."]);
  });

  it("finds nothing on the real page while the list is locked", () => {
    expect(readScreen(lockedPhoto)).toBeNull();
  });

  it("names the page when the slash is read as a bar", () => {
    const page = { ...lockedPhoto, lines: [...lockedPhoto.lines, box("Stunts 12/397", 900, 500)] };
    expect(readScreen(page)?.subject).toBe("Progress / Stats");
  });
});

// Drawn screens: no real 100% Completion or Collections screenshot existed when these were written.
const box = (text: string, x: number, y: number, h = 30, w = 200): OcrBox => ({ text, x, y, w, h });
const screen = (...lines: OcrBox[]): OcrScreen => ({ width: 1920, height: 1080, lines });
const field = (s: OcrScreen, r: string) => readScreen(s)?.fields.find((f) => f.ref === r);

describe("values", () => {
  it("reads the forms a counter may take", () => {
    expect(parseValue("12/50")).toMatchObject({ kind: "counter", have: 12, of: 50, fixed: false });
    expect(parseValue("12 / 50")).toMatchObject({ kind: "counter", have: 12, of: 50 });
    expect(parseValue("12 of 50")).toMatchObject({ kind: "counter", have: 12, of: 50 });
    expect(parseValue("$45,000 / $100,000")).toMatchObject({
      kind: "counter",
      have: 45_000,
      of: 100_000,
      dollars: true,
    });
    expect(parseValue("$45.5K")).toMatchObject({ kind: "single", have: 45_500, dollars: true });
    expect(parseValue("Complete")).toMatchObject({ kind: "complete" });
    expect(parseValue("57.6%")).toMatchObject({ kind: "percent", percent: 57.6 });
    expect(parseValue("Stunts")).toBeNull();
    expect(parseValue("0/0")).toBeNull();
  });

  it("puts back digits OCR took for letters, and says so", () => {
    expect(parseValue("1O/5O")).toMatchObject({ have: 10, of: 50, fixed: true });
    expect(parseValue("l2 of 4O")).toMatchObject({ have: 12, of: 40, fixed: true });
  });

  it("reads thousands written with commas or dots", () => {
    expect(parseNumber("100,000")).toBe(100_000);
    expect(parseNumber("1.234")).toBe(1234);
    expect(parseNumber("$1M")).toBe(1_000_000);
    expect(Number.isNaN(parseNumber("1.5"))).toBe(true);
  });
});

describe("the 100% Completion list", () => {
  // Names on the left, values in a column on the right, a header with the overall figure.
  const list = screen(
    box("PROGRESS / STATS", 30, 20),
    box("100% Completion", 60, 120),
    box("57.6%", 1500, 120),
    box("Story Completion", 600, 200),
    box("1/1", 1500, 200),
    box("Gang Operations", 600, 250),
    box("12/39", 1500, 250),
    box("Narcotics Fenced", 600, 300),
    box("$45,000 / $100,000", 1500, 300),
    box("Stunts", 600, 350),
    box("120/400", 1500, 350),
    box("Cocaine Flamingos Destroyed", 600, 400),
    box("1OO/125", 1500, 400),
    box("Bank Jobs", 600, 450),
    box("Complete", 1500, 450),
  );

  it("reads each line beside its value", () => {
    const r = readScreen(list)!;
    expect(r.subject).toBe("Progress / Stats");
    expect(r.notes).toContain("The game shows 57.6% overall.");
    expect(field(list, ref.line("story"))).toMatchObject({ done: true, sure: true });
    expect(field(list, ref.line("gang-operations"))).toMatchObject({
      count: 12,
      target: 39,
      sure: true,
      seen: "Gang Operations 12/39",
    });
    expect(field(list, ref.line("narcotics-fenced"))).toMatchObject({
      count: 45_000,
      sure: true,
    });
    expect(field(list, ref.line("bank-jobs"))).toMatchObject({ done: true, sure: true });
  });

  it("keeps a total the pack does not know, for a check, and says so", () => {
    expect(field(list, ref.line("stunts"))).toMatchObject({ count: 120, sure: false });
    expect(readScreen(list)!.notes.join(" ")).toMatch(/Stunts: the screen counts to 400/);
  });

  it("leaves a counter with letters read as digits unsure", () => {
    expect(field(list, ref.line("cocaine-flamingos"))).toMatchObject({ count: 100, sure: false });
  });
});

describe("Progress pages before the checklist opens", () => {
  it("reads a value just under its name, and the other names a line goes by", () => {
    const page = screen(
      box("PROGRESS / COLLECTIONS", 30, 20),
      box("Collectible Card Sets", 600, 200),
      box("4 of 18", 600, 240),
      box("WAiNK Locations", 600, 320),
      box("37 of 108", 600, 360),
    );
    const r = readScreen(page)!;
    expect(r.subject).toBe("Progress / Collections");
    expect(field(page, ref.line("card-sets"))).toMatchObject({ count: 4, sure: true });
    expect(field(page, ref.line("waink-locations"))).toMatchObject({ count: 37, sure: true });
  });

  it("reads a name and value Tesseract joined into one box, with a slip in the name", () => {
    const page = screen(
      box("Vehicles 121/277", 600, 200),
      box("Undrwater Discoveries 9/33", 600, 260),
    );
    expect(field(page, ref.line("vehicles-discovered"))).toMatchObject({ count: 121, sure: true });
    expect(field(page, ref.line("underwater-discoveries"))).toMatchObject({
      count: 9,
      sure: false,
    });
  });

  it("does not give a menu entry the value of the name beside it", () => {
    // A left menu entry with no value, level with a detail row on the right.
    const page = screen(box("Animals", 40, 300), box("Weapons", 900, 300), box("30/66", 1500, 300));
    expect(field(page, ref.line("animals-discovered"))).toBeUndefined();
    expect(field(page, ref.line("weapons-discovered"))).toMatchObject({ count: 30, sure: true });
  });

  it("is not the story finished when the list is locked", () => {
    const locked = screen(
      box("PROGRESS / STATS", 30, 20),
      box("100% Completion", 60, 120),
      box("FINISH JASON AND LUCIA'S STORY", 900, 120, 30, 450),
      box("Earnings", 60, 200),
    );
    expect(readScreen(locked)).toBeNull();
  });

  it("does not take a line's part for the whole line", () => {
    // Stunt jumps are 130 of the 397 stunts: not the Stunts line.
    expect(readScreen(screen(box("Stunt Jumps", 600, 200), box("12/130", 1500, 200)))).toBeNull();
  });
});

describe("the PS5 trophy list", () => {
  const trophies = screen(
    box("Grand Theft Auto VI", 100, 40, 40, 500),
    box("Trophies", 100, 100),
    box("Ten Pin", 300, 200),
    box("Kick 10 people off bikes within 60 seconds", 300, 240, 24, 600),
    box("Earned 03/12/2026", 1400, 200),
    box("Sneakthief", 300, 320),
    box("Rob a jewelry store without being seen", 300, 360, 24, 600),
    box("Cunning Stunts", 300, 440),
    box("Complete 250 stunts", 300, 480, 24, 400),
    box("120/250", 1400, 480),
  );

  it("marks a trophy earned only when its card says so", () => {
    const r = readScreen(trophies)!;
    expect(r.subject).toBe("Trophies");
    expect(field(trophies, ref.trophy("ten-pin"))).toMatchObject({ done: true, sure: true });
    expect(field(trophies, ref.trophy("sneakthief"))).toBeUndefined();
    expect(field(trophies, ref.trophy("cunning-stunts"))).toBeUndefined();
  });

  it("reads a trophy's counter into the line it shares", () => {
    expect(field(trophies, ref.line("stunts"))).toMatchObject({ count: 120, sure: true });
  });

  it("does not take a progress counter for a date", () => {
    const one = screen(box("Ten Pin", 300, 200), box("3/10", 1400, 200));
    expect(readScreen(one)).toBeNull();
  });
});

describe("screens that are not GTA 6 progress", () => {
  it("returns null", () => {
    expect(readScreen(screen())).toBeNull();
    expect(readScreen(screen(box("HAN 86", 100, 60), box("12/20", 1500, 330)))).toBeNull();
  });
});
