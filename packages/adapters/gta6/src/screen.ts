// Turns the text read from one GTA 6 screenshot into checklist and trophy progress. The game runs on a
// console, so the player's browser reads the screenshot (Tesseract) and sends only the text; this
// decides what it means. Nothing here is applied: the player ticks every field on /gta6.
//
// No real screenshot of the 100% Completion list or the Collections pages existed when this was
// written (task 2.4, 2026-12-08). The one real Progress screen seen (Progress / Stats, a left list of
// categories beside a detail pane) shaped the rules: find a line's name, then the value beside it or
// just under it, in any of the forms the game might use: "12/50", "12 of 50", "$45,000 / $100,000",
// a lone number, or "Complete". A value whose total is not the pack's is kept, but for a check.
import { maxCount } from "./completion";
import { LINES, TROPHIES, type Line, type Trophy } from "./data";
import { ref } from "./graph";

/** A piece of text and where it sits, in the screenshot's pixels. */
export type OcrBox = { text: string; x: number; y: number; w: number; h: number };
export type OcrScreen = { width: number; height: number; lines: OcrBox[] };

/** One thing the screen says about one checklist line or trophy. */
export type ReadField = {
  ref: string;
  title: string;
  /** The counter as read, never past what can exist. */
  count?: number;
  /** What the checklist needs, to show beside the count. */
  target?: number;
  /** The screen says it is complete, or the trophy is earned. */
  done?: boolean;
  /** False when the reading needs a closer look; the review leaves it unticked. */
  sure: boolean;
  /** The text it came from, to check against the screen. */
  seen: string;
};

export type ScreenReading = {
  /** What the screen is, such as "Progress / Stats" or "Trophies". */
  subject: string;
  fields: ReadField[];
  /** What was seen but could not become a field, such as a total the pack does not know. */
  notes: string[];
};

/** Accents dropped, so French reads the same with or without them ("Véhicules", "Vehicules"). */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

/**
 * Upper case without accents, "&" as AND, a bar as I (Tesseract's usual slip: "Bad Luck, | Guess"),
 * apostrophes and stars dropped, anything else not a letter or digit as one space.
 */
export const normalize = (s: string) =>
  plain(s)
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/\|/g, "I")
    .replace(/['’`*]/g, "")
    .replace(/[^A-Z0-9%]+/g, " ")
    .trim();

/** Edit distance, giving up past `max`. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    if (Math.min(...next) > max) return false;
    row = next;
  }
  return row[b.length]! <= max;
}

/** Exact, or a letter or two off for long names (OCR slips); short names must be exact. */
function matches(label: string, name: string): "exact" | "near" | null {
  if (label === name) return "exact";
  const max = name.length >= 14 ? 2 : name.length >= 7 ? 1 : 0;
  return max && within(label, name, max) ? "near" : null;
}

// Other names a line may go by on the Progress pages, before the checklist opens. Guesses until
// real screens are seen; a wrong one only costs a missed reading.
const OTHER_NAMES: Record<string, string[]> = {
  // The French game, as seen on the owner's screen (2026-12-08). The other lines' French names are
  // not known yet: the owner's 100% list stays locked until the story is done.
  story: ["Progression dans l'histoire"],
  "gang-operations": ["Gang Ops"],
  "smash-n-grabs": ["Smash and Grabs", "Smash n Grab"],
  "stick-ups": ["Stickups"],
  "card-sets": ["Card Sets"],
  "waink-locations": ["WAiNK Locations", "WAiNK Scans", "Locations Scanned"],
  "cocaine-flamingos": ["Cocaine Flamingos", "Flamingos Destroyed"],
  "discovered-styles": ["Styles Discovered", "Styles"],
  "unique-races": ["Races Won"],
  "race-challenge-golds": ["Race Challenges"],
  "shooting-range-golds": ["Shooting Range"],
  "mini-golf": ["Mini Golf Locations", "Mini Golf"],
  "drone-time-trials": ["Drone Time Trials", "Top Fun Drone Races"],
  "bret-target-decks": ["Target Decks"],
  "vehicles-discovered": ["Vehicles"],
  "weapons-discovered": ["Weapons"],
  "animals-discovered": ["Animals"],
};

type Named<T> = { item: T; names: string[] };
const lineNames: Named<Line>[] = LINES.map((l) => ({
  item: l,
  names: [l.name, ...(OTHER_NAMES[l.id] ?? [])].map(normalize),
}));
const trophyNames: Named<Trophy>[] = TROPHIES.map((t) => ({ item: t, names: [normalize(t.name)] }));

function find<T>(label: string, list: Named<T>[]): { item: T; exact: boolean } | null {
  let near: T | null = null;
  for (const { item, names } of list) {
    for (const n of names) {
      const m = matches(label, n);
      if (m === "exact") return { item, exact: true };
      if (m === "near") near ??= item;
    }
  }
  return near ? { item: near, exact: false } : null;
}

// The real 100% Completion list adds a word to most names: "Optional Tasks Completed", "Gang
// Operations Cleared", "Bank Jobs Fully Completed" (seen 2026-12-08).
const QUALIFIER = / (FULLY COMPLETED|COMPLETED|CLEARED|FOUND|COLLECTED|DONE)$/;

/** A checklist line by its name, with or without the word the list adds after it. */
function findLine(label: string) {
  return (
    find(label, lineNames) ??
    (QUALIFIER.test(label) ? find(label.replace(QUALIFIER, ""), lineNames) : null)
  );
}

// Values ----------------------------------------------------------------------------------------

type Value =
  | { kind: "counter"; have: number; of: number; dollars: boolean }
  | { kind: "single"; have: number; dollars: boolean }
  | { kind: "complete" }
  | { kind: "percent"; percent: number };
type Read = Value & { text: string; /** OCR letters were taken for digits. */ fixed: boolean };

// A number: digits with commas or dots, or groups of three after a space ("189 916", as the French
// screens write it), with a $ before and a K or M after.
const NUM = String.raw`\$?\s?\d(?:[\d.,]|\s(?=\d{3}\b))*\s?[KM]?`;
const COUNTER = new RegExp(`^(${NUM})\\s*(?:/|OF)\\s*(${NUM})$`);
const SINGLE = new RegExp(`^(${NUM})$`);
const PERCENT = /^(\d{1,4}(?:[.,]\d{1,2})?)\s?%$/;
const COMPLETE = /^(COMPLETED?|DONE|FINISHED|EARNED|TERMINEE?S?|FAIT|OBTENU)$/;

/** "45,000", "$45.5K", "1.234" (a dot as thousands), "100": the whole number, or NaN. */
export function parseNumber(raw: string): number {
  const s = raw.replace(/[$\s]/g, "");
  const suffix = /[KM]$/.exec(s)?.[0];
  if (suffix) {
    const n = Number(s.slice(0, -1).replace(/,/g, "")) * (suffix === "K" ? 1_000 : 1_000_000);
    return Number.isFinite(n) ? Math.round(n) : NaN;
  }
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

/** A value as the game might write it, or null. Letters OCR mistakes for digits are put right. */
export function parseValue(text: string): Read | null {
  const upper = plain(text)
    .trim()
    .toUpperCase()
    // A bar between two numbers is the slash, as the game draws it thin: "$21,860 | $100,000".
    .replace(/(\d)\s*\|\s*(?=\$?\s?\d)/g, "$1 / ")
    // The amount before the currency sign, as in French ("189 916 $"); Tesseract may read § for $.
    .replace(/^(\d[\d.,\s]*?)\s*[$§]$/, "$$$1");
  // Inside anything with a digit: O for 0, I l | for 1.
  const s = upper.replace(/[\dOIL|$.,]+/g, (t) =>
    /\d/.test(t) ? t.replace(/O/g, "0").replace(/[IL|]/g, "1") : t,
  );
  const fixed = s !== upper;
  const base = { text: text.trim(), fixed };
  if (COMPLETE.test(s)) return { kind: "complete", ...base };
  let m = PERCENT.exec(s);
  if (m) {
    const percent = Number(m[1]!.replace(",", "."));
    // The game writes one decimal ("18.8 %"); a lost point reads "188%". Taken back, for a check.
    if (/^\d{3,4}$/.test(m[1]!) && percent > 100 && percent <= 1000) {
      return { kind: "percent", percent: percent / 10, ...base, fixed: true };
    }
    return { kind: "percent", percent, ...base };
  }
  m = COUNTER.exec(s);
  if (m) {
    const have = parseNumber(m[1]!);
    const of = parseNumber(m[2]!);
    if (Number.isNaN(have) || Number.isNaN(of) || of === 0) return null;
    return { kind: "counter", have, of, dollars: s.includes("$"), ...base };
  }
  m = SINGLE.exec(s);
  if (m) {
    const have = parseNumber(m[1]!);
    if (Number.isNaN(have)) return null;
    return { kind: "single", have, dollars: s.includes("$"), ...base };
  }
  return null;
}

/**
 * A box that is a name followed by its value, as Tesseract often joins them: the two parts. A word
 * such as "Completed" at the end is part of the name ("Optional Tasks Completed"), never the value.
 */
function split(text: string): { label: string; value: Read | null } {
  const words = text.trim().split(/\s+/);
  for (let k = Math.min(5, words.length - 1); k >= 1; k--) {
    const value = parseValue(words.slice(-k).join(" "));
    if (value && value.kind !== "complete") return { label: words.slice(0, -k).join(" "), value };
  }
  return { label: text, value: null };
}

// Layout ----------------------------------------------------------------------------------------

type Row = { boxes: OcrBox[]; mid: number; h: number };

/** Boxes on one level, left to right. A box joins a row when its middle is close to the row's. */
function rows(lines: OcrBox[]): Row[] {
  const sorted = lines.filter((l) => l.text.trim()).sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const out: Row[] = [];
  for (const b of sorted) {
    const mid = b.y + b.h / 2;
    const last = out.at(-1);
    if (last && Math.abs(mid - last.mid) <= Math.max(last.h, b.h) * 0.6) last.boxes.push(b);
    else out.push({ boxes: [b], mid, h: b.h });
  }
  for (const r of out) r.boxes.sort((a, b) => a.x - b.x);
  return out;
}

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .replace(/(^|[\s/])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase())
    .replace(/\s+/g, " ");

// English and French month names ("Nov 26, 2026", "26 nov. 2026"); MAR covers MARS.
const MONTHS = "JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|FEV|AVR|MAI|JUIN|JUIL|AOUT";
const DATE = new RegExp(
  String.raw`\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{1,2}(ER)? (${MONTHS})[A-Z]*\.? \d{4}\b|\b(${MONTHS})[A-Z]*\.? \d{1,2},? \d{4}\b`,
);
/** An earned trophy's card says so (Earned, Unlocked; Obtenu, Débloqué), or gives the day. */
const earnedMark = (raw: string) => {
  const n = normalize(raw);
  if (/\bNOT EARNED\b|\bLOCKED\b|\b(NON|PAS) OBTENU|\bVERROUILLE/.test(n)) return false;
  return (
    /\bEARNED\b|\bUNLOCKED\b|\bOBTENUE?\b|\bDEBLOQUEE?\b/.test(n) ||
    DATE.test(plain(raw).toUpperCase())
  );
};

const amount = (line: Line, n: number) =>
  line.unit === "dollars" ? `$${n.toLocaleString("en-US")}` : n.toLocaleString("en-US");

// Reading ---------------------------------------------------------------------------------------

/** Reads one screen. Null when nothing on it is about GTA 6 progress. */
export function readScreen(screen: OcrScreen): ScreenReading | null {
  const all = rows(screen.lines);
  const fields: ReadField[] = [];
  const notes: string[] = [];
  const byRef = new Map<string, ReadField>();

  const add = (f: ReadField) => {
    const before = byRef.get(f.ref);
    if (!before) {
      byRef.set(f.ref, f);
      fields.push(f);
    } else if (before.count !== f.count || before.done !== f.done) {
      // The same line twice with two values: keep the first, for a check.
      before.sure = false;
      notes.push(`${f.title} appears twice: “${before.seen}” and “${f.seen}”.`);
    }
  };

  /** The value right of a box on its row, or just under it; only a box that is nothing but a value. */
  const valueNear = (row: Row, i: number): { value: Read; box: OcrBox } | null => {
    const box = row.boxes[i]!;
    const right = row.boxes[i + 1];
    if (right && right.x - (box.x + box.w) <= screen.width * 0.8) {
      const value = parseValue(right.text);
      // Another name in between means the value belongs to it.
      if (!value) return null;
      // "5 / 50" with its thin slash lost: two numbers side by side are a counter.
      const next = row.boxes[i + 2];
      const of =
        next && next.x - (right.x + right.w) <= Math.max(right.h, 12) * 4 && parseValue(next.text);
      if (value.kind === "single" && of && of.kind === "single" && of.have > 0) {
        const joined = {
          ...right,
          text: `${right.text} / ${next.text}`,
          w: next.x + next.w - right.x,
        };
        return {
          value: {
            kind: "counter",
            have: value.have,
            of: of.have,
            dollars: value.dollars || of.dollars,
            text: joined.text,
            fixed: value.fixed || of.fixed,
          },
          box: joined,
        };
      }
      return { value, box: right };
    }
    const at = all.indexOf(row);
    for (const below of all.slice(at + 1, at + 2)) {
      if (below.mid - row.mid > Math.max(row.h, box.h) * 1.8) break;
      const under = below.boxes.find((b) => Math.abs(b.x - box.x) <= screen.width * 0.05);
      const value = under && parseValue(under.text);
      if (under && value) return { value, box: under };
    }
    return null;
  };

  const lineField = (line: Line, exact: boolean, value: Read, seen: string) => {
    const base = { ref: ref.line(line.id), title: line.name, seen };
    const sure = exact && !value.fixed;
    if (line.unit === "story") {
      // The real list writes it as a share: "Story Completion 100.0 %".
      const finished =
        value.kind === "complete" ||
        (value.kind === "counter" && value.have >= value.of) ||
        (value.kind === "percent" && value.percent >= 100);
      if (finished) add({ ...base, done: true, sure });
      else if (value.kind === "percent") notes.push(`Story: ${value.percent}% done.`);
      return;
    }
    if (value.kind === "percent") {
      notes.push(`${line.name}: the screen shows ${value.percent}%, not a count.`);
      return;
    }
    if (value.kind === "complete") {
      add({ ...base, done: true, target: line.target, sure });
      return;
    }
    const count = Math.min(value.have, maxCount(line));
    const wrongUnit = value.dollars !== (line.unit === "dollars") && value.dollars;
    if (value.kind === "single") {
      add({ ...base, count, target: line.target, sure: sure && !wrongUnit });
      return;
    }
    const known = [line.target, line.total].filter((n): n is number => n !== undefined);
    let fits = known.includes(value.of);
    // The list draws "/ 7" thin and dim, and Tesseract may read "/17": the pack's total after a 1.
    const dim = String(value.of);
    if (!fits && dim.startsWith("1") && known.includes(Number(dim.slice(1)))) {
      add({ ...base, count, target: line.target, sure: false });
      return;
    }
    if (!fits) {
      notes.push(
        `${line.name}: the screen counts to ${amount(line, value.of)}, the pack to ${known
          .map((n) => amount(line, n))
          .join(
            " or ",
          )}. A Jason or Lucia tab may show one character's share; otherwise the pack needs a fix.`,
      );
    }
    add({
      ...base,
      count,
      target: line.target,
      sure: sure && fits && !wrongUnit && value.have <= value.of,
    });
  };

  let subject: string | undefined;
  let trophyScreen = false;
  /** The "Unlocked" lines of trophies found, so the others can be noted. */
  const marksUsed = new Set<OcrBox>();

  all.forEach((row, r) => {
    const rowText = row.boxes.map((b) => b.text).join("  ");
    const rowNorm = normalize(rowText);
    // "PROGRESS / STATS"; Tesseract may read the slash as a bar.
    if (!subject && /^PROGRESS(ION)? [A-Z]/.test(rowNorm) && /[/|]/.test(rowText)) {
      const title = row.boxes.find((b) => /PROGRESS/i.test(b.text))?.text ?? rowText;
      subject = titleCase(title.replace(/\s*[/|]\s*/, " / "));
    }
    if (/\bTROPH(Y|IES|EES?)\b|\bACHIEVEMENTS?\b|\bSUCCES\b/.test(rowNorm)) trophyScreen = true;

    row.boxes.forEach((box, i) => {
      // "Progression à 100 %", the French title, ends in what looks like a value: kept whole.
      const french100 = /^PROGRESSION A 100 ?%$/.test(normalize(box.text));
      const own = french100 ? { label: box.text, value: null } : split(box.text);
      const label = normalize(own.value ? own.label : box.text);
      if (!label) return;
      const near = own.value ? { value: own.value, box } : valueNear(row, i);
      const seen = near && near.box !== box ? `${box.text} ${near.box.text}` : box.text;

      if ((french100 || /^(100% )?COMPLETION$/.test(label)) && near?.value.kind === "percent") {
        notes.push(`The game shows ${near.value.percent}% overall.`);
        subject ??= "100% Completion";
        return;
      }
      const line = findLine(label);
      if (line) {
        if (near) lineField(line.item, line.exact, near.value, seen);
        return;
      }
      const trophy = find(label, trophyNames);
      if (trophy) readTrophy(trophy.item, trophy.exact, box, r);
    });
  });

  /**
   * A trophy's card: its name, then its text on a line or two, a date or "Unlocked", and a counter for
   * some. On the real list the date sits about five name heights below the name.
   */
  function readTrophy(t: Trophy, exact: boolean, name: OcrBox, at: number) {
    trophyScreen = true;
    const card: OcrBox[] = [];
    for (const row of all.slice(at, at + 8)) {
      if (row.mid - all[at]!.mid > name.h * 7) break;
      for (const b of row.boxes) {
        if (b === name) continue;
        if (b.x < name.x - screen.width * 0.05 || b.x > name.x + screen.width * 0.6) continue;
        // The next trophy's name ends this card.
        if (row !== all[at] && find(normalize(b.text), trophyNames)) return finish();
        card.push(b);
      }
    }
    finish();

    function finish() {
      const mark = card.find((b) => earnedMark(b.text));
      if (mark) {
        marksUsed.add(mark);
        const seen = `${name.text} · ${mark.text}`;
        add({ ref: ref.trophy(t.id), title: t.name, done: true, sure: exact, seen });
      }
      // A trophy that shares a line's counter shows that counter: "120/250" for Cunning Stunts.
      const shared = t.counts && LINES.find((l) => l.id === t.counts!.line);
      if (!shared) return;
      for (const b of card) {
        const v = parseValue(b.text);
        if (v?.kind !== "counter" || v.of !== t.counts!.target) continue;
        add({
          ref: ref.line(shared.id),
          title: shared.name,
          count: Math.min(v.have, maxCount(shared)),
          target: shared.target,
          sure: exact && !v.fixed && v.have <= v.of,
          seen: `${t.name} ${b.text}`,
        });
        break;
      }
    }
  }

  if (trophyScreen) {
    const boxes = all.flatMap((r) => r.boxes);
    // "32 of 55" at the top of the list.
    for (const b of boxes) {
      const v = parseValue(b.text);
      if (v?.kind === "counter" && v.of === TROPHIES.length) {
        notes.push(`The list shows ${v.have} of ${v.of} trophies earned.`);
        break;
      }
    }
    // An earned card whose name is not one of the pack's: the name is the card's first line, the
    // top of the column of text above its date.
    let after = -1;
    for (const mark of boxes.filter((b) => earnedMark(b.text))) {
      if (!marksUsed.has(mark)) {
        const title = boxes
          .filter(
            (b) => b.y > after && b.y < mark.y && Math.abs(b.x - mark.x) <= screen.width * 0.03,
          )
          .sort((a, b) => a.y - b.y)[0];
        if (title)
          notes.push(`“${title.text}” is earned but is not a trophy of the pack. Check the name.`);
      }
      after = mark.y;
    }
  }

  if (!fields.length && !notes.length) return null;
  return {
    subject: subject ?? (trophyScreen ? "Trophies" : "Screenshot"),
    fields,
    notes,
  };
}
