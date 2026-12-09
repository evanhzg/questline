import { describe, expect, it } from "vitest";
import drawnStats from "./fixtures/drawn-stats.json";
import lockedPhoto from "./fixtures/photo-stats-locked.json";
import achievements from "./fixtures/real-achievements.json";
import completionList from "./fixtures/real-completion-list.json";
import gangsFrench from "./fixtures/real-gangs-french.json";
import partnerSmall from "./fixtures/real-partner-small.json";
import muscleCars from "./fixtures/real-vehicles-muscle.json";
import sedans from "./fixtures/real-vehicles-sedans.json";
import { ref } from "./graph";
import { parseNumber, parseValue, readScreen, type OcrBox, type OcrScreen } from "./screen";

// Real screenshots from the owner (2026-12-08), read by tesseract.js 7 with the browser's settings:
// lowest channel as grey, inverted, sparse text, lines cut at wide gaps, small images upscaled.
const summary = (s: OcrScreen) =>
  readScreen(s)?.fields.map((f) => [f.ref, f.count ?? f.done, f.sure]);

describe("real screenshots", () => {
  it("reads the 100% Completion list, whose names end in Completed or Cleared", () => {
    expect(summary(completionList)).toEqual([
      [ref.line("story"), true, true],
      [ref.line("optional-tasks"), 60, true],
      [ref.line("gang-operations"), 1, true],
      [ref.line("bank-jobs"), 3, true],
      [ref.line("payday-loan-jobs"), 0, true],
      [ref.line("smash-n-grabs"), 2, true],
      [ref.line("stick-ups"), 5, true],
      [ref.line("narcotics-fenced"), 16_000, true],
      [ref.line("jewelry-fenced"), 21_860, true],
    ]);
    expect(readScreen(completionList)!.notes).toEqual(["The game shows 60.6% overall."]);
  });

  it("reads the story from a small Jason & Lucia page, and nothing that is not a line", () => {
    expect(summary(partnerSmall)).toEqual([[ref.line("story"), true, true]]);
  });

  it("reads the earned trophies of an achievements list, and its total", () => {
    const r = readScreen(achievements)!;
    expect(r.subject).toBe("Trophies");
    expect(r.fields.every((f) => f.done && f.sure)).toBe(true);
    expect(r.fields.map((f) => f.ref)).toEqual(
      [
        "pest-control",
        "sneakthief",
        "bad-luck-i-guess",
        "treat-yo-self",
        "dime-on-the-dollar",
        "lets-go-bowling",
        "in-the-beginning",
      ].map(ref.trophy),
    );
    expect(r.notes).toEqual(["The list shows 32 of 55 trophies earned."]);
  });

  it("finds nothing on vehicle grids (1 / 24 is the cursor) or a gang's page", () => {
    expect(readScreen(muscleCars)).toBeNull();
    expect(readScreen(sedans)).toBeNull();
    expect(readScreen(gangsFrench)).toBeNull();
  });
});

describe("real slips", () => {
  it("reads a bar between numbers as the slash, and a trailing currency", () => {
    expect(parseValue("$21,860 | $100,000")).toMatchObject({
      have: 21_860,
      of: 100_000,
      fixed: false,
    });
    expect(parseValue("189 916 $")).toMatchObject({ kind: "single", have: 189_916, dollars: true });
    expect(parseValue("189 916 §")).toMatchObject({ have: 189_916, dollars: true });
  });

  it("joins two numbers whose slash was lost", () => {
    const page = screen(
      box("STICK UPS FULLY COMPLETED", 900, 780),
      box("5", 1806, 787, 26, 20),
      box("50", 1848, 788, 26, 30),
    );
    expect(field(page, ref.line("stick-ups"))).toMatchObject({ count: 5, sure: true });
  });

  it("takes /17 for a dim / 7, but leaves it for a check", () => {
    const page = screen(box("PAYDAY LOAN JOBS FULLY COMPLETED", 900, 660), box("0/17", 1800, 660));
    expect(field(page, ref.line("payday-loan-jobs"))).toMatchObject({ count: 0, sure: false });
    expect(readScreen(page)!.notes).toEqual([]);
  });

  it("notes an earned trophy that is not in the pack", () => {
    const list = screen(
      box("Achievements", 100, 100),
      box("Brand New Trophy", 400, 300),
      box("Do something new.", 400, 360),
      box("Unlocked Nov 26, 2026", 400, 420),
    );
    expect(readScreen(list)!.notes).toEqual([
      "“Brand New Trophy” is earned but is not a trophy of the pack. Check the name.",
    ]);
  });
});

// The owner plays in French. Boxes as Tesseract read them on an iPhone photo of the TV (2026-12-08),
// prepared as a photo (cut to the screen, top-hat), on the Jason et Lucia page.
describe("the French game", () => {
  const page = (...more: OcrBox[]): OcrScreen => ({
    width: 2560,
    height: 1920,
    lines: [
      { text: "PROGRESSION | STATISTIQUES", x: 332, y: 804, w: 422, h: 52 },
      { text: "PROGRESSION PARTENAIRE", x: 1249, y: 990, w: 353, h: 41 },
      { text: "TEMPS DE JEU", x: 1245, y: 1126, w: 169, h: 47 },
      { text: "08:42:50", x: 2112, y: 1159, w: 120, h: 30 },
      { text: "VÉHICULES REMARQUABLES TROUVÉS", x: 1236, y: 1312, w: 420, h: 50 },
      { text: "0 / 266", x: 2128, y: 1350, w: 110, h: 30 },
      ...more,
    ],
  });

  it("names the page, and notes the story's share, a lost point put back", () => {
    const r = readScreen(
      page(
        { text: "PROGRESSION DANS L'HISTOIRE", x: 1247, y: 1062, w: 366, h: 50 },
        { text: "188%", x: 2137, y: 1097, w: 79, h: 27 },
      ),
    )!;
    expect(r.subject).toBe("Progression / Statistiques");
    expect(r.fields).toEqual([]);
    expect(r.notes).toEqual(["Story: 18.8% done."]);
  });

  it("reads the story done, with or without accents and the apostrophe", () => {
    for (const name of ["PROGRESSION DANS L’HISTOIRE", "PROGRESSION DANS LHISTOIRE"]) {
      const s = page({ text: name, x: 1247, y: 1062, w: 366, h: 50 }, box("100.0 %", 2137, 1097));
      expect(field(s, ref.line("story"))).toMatchObject({ done: true, sure: true });
    }
  });

  it("finds nothing on a stats page without the story", () => {
    expect(readScreen(page())).toBeNull();
  });

  it("takes the game's overall figure from Progression à 100 %", () => {
    const s = page(box("Progression à 100 %", 300, 979), box("18,9 %", 900, 979));
    expect(readScreen(s)!.notes).toEqual(["The game shows 18.9% overall."]);
  });

  it("reads French words for done, and French dates on a trophy card", () => {
    expect(parseValue("TERMINÉ")).toMatchObject({ kind: "complete" });
    const list = screen(
      box("Trophées", 100, 100),
      box("Pest Control", 400, 300),
      box("Obtenu le 26 nov. 2026", 400, 360),
      box("Sneakthief", 400, 600),
      box("Non obtenu", 400, 660),
    );
    expect(readScreen(list)!.fields.map((f) => f.ref)).toEqual([ref.trophy("pest-control")]);
  });
});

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

  it("puts back the point of a share, which the game always writes with one decimal", () => {
    expect(parseValue("188%")).toMatchObject({ kind: "percent", percent: 18.8, fixed: true });
    expect(parseValue("1000 %")).toMatchObject({ kind: "percent", percent: 100, fixed: true });
    expect(parseValue("100%")).toMatchObject({ kind: "percent", percent: 100, fixed: false });
    expect(parseValue("60.6 %")).toMatchObject({ kind: "percent", percent: 60.6, fixed: false });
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
