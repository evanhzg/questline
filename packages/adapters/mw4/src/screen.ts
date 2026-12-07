// Turns the text read from one MW4 screenshot into camo progress. The desktop agent reads the screen
// (Windows OCR for labels, Tesseract for "23/50" counters); this decides what it means. It looks for a
// weapon name, then for that weapon's camo names and challenge texts, and pairs each with the nearest
// counter. A counter's target tells the mode apart, since a challenge counts to a different number in
// Multiplayer, DMZ and Warzone. Nothing here is applied: the player confirms every field on /camos.
import { MODES, WEAPONS, type Mode, type Weapon } from "./data";
import { buildGraph, ref, type Graph, type GraphNode } from "./graph";

/** A piece of text and where it sits, in the screenshot's pixels. */
export type OcrBox = { text: string; x: number; y: number; w: number; h: number };
export type OcrCounter = OcrBox & { conf?: number; sure: boolean };
export type OcrScreen = { width: number; height: number; lines: OcrBox[]; counters: OcrCounter[] };

/** One thing the screen says about one camo. */
export type ReadField = {
  ref: string;
  title: string;
  mode?: Mode;
  /** The counter as read, never past its target. */
  count?: number;
  target?: number;
  /** The screen says the camo is complete. */
  done?: boolean;
  /** False when the reading needs a closer look; the review leaves it unticked. */
  sure: boolean;
  /** The text it came from, to check against the screen. */
  seen: string;
};

export type ScreenReading = {
  weapon: string;
  weaponName: string;
  fields: ReadField[];
  /** What was seen but could not become a field, such as a target the pack does not know. */
  notes: string[];
};

/** Upper case, slashed zeros as zeros, anything else that is not a letter or digit as one space. */
export const normalize = (s: string) =>
  s
    .toUpperCase()
    .replace(/[ØΘ]/g, "0")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row[j]!;
      row[j] = next;
    }
  }
  return row[b.length]!;
}

/** Whether a line is this name: equal, the name followed by more words, or one letter off for long names. */
function namesLine(line: string, name: string): boolean {
  if (line === name || line.startsWith(`${name} `)) return true;
  return name.length >= 5 && distance(line, name) <= 1;
}

/** Whether a line mentions this name as whole words anywhere. */
const mentions = (line: string, name: string) => ` ${line} `.includes(` ${name} `);

// Words every challenge shares; the rest tell challenges apart.
const COMMON = new Set(
  "KILLS KILL TIMES WITH THE A AN IN ON OF FROM WHILE WITHOUT GET ENEMY ENEMIES PLAYERS PLAYER".split(
    " ",
  ),
);
const keywords = (text: string) =>
  normalize(text)
    .split(" ")
    .filter((w) => w.length > 2 && !COMMON.has(w) && !/^\d+$/.test(w));

type Anchor = {
  box: OcrBox;
  node: GraphNode;
  /** Modes the line's own text points to, when it is a challenge text. */
  modes?: Mode[];
};

const MODE_WORDS: Record<string, Mode> = { MULTIPLAYER: "mp", DMZ: "dmz", WARZONE: "wz" };

/** The one mode the screen names, if it names exactly one. */
function modeHint(lines: string[]): Mode | undefined {
  const seen = new Set<Mode>();
  for (const l of lines)
    for (const w of l.split(" ")) {
      const m = MODE_WORDS[w];
      if (m) seen.add(m);
    }
  return seen.size === 1 ? [...seen][0] : undefined;
}

/** The weapon a screen is about: the one whose name is written largest. */
function findWeapon(lines: OcrBox[], norm: string[]): Weapon | undefined {
  let best: { w: Weapon; h: number } | undefined;
  for (const w of WEAPONS) {
    const name = normalize(w.name);
    lines.forEach((l, i) => {
      if (!(namesLine(norm[i]!, name) || mentions(norm[i]!, name))) return;
      if (!best || l.h > best.h) best = { w, h: l.h };
    });
  }
  return best?.w;
}

const COUNTER = /^(\d{1,4})\/(\d{1,4})$/;
const LEVEL = /^(WEAPON )?(?:LEVEL|LVL) (\d{1,3})$/;
const COMPLETE = /^(COMPLETE|COMPLETED|UNLOCKED)$/;

/** Reads one screen. Null when it is not an MW4 camo screen (no weapon of the pack is named). */
export function readScreen(screen: OcrScreen, graph: Graph = buildGraph()): ScreenReading | null {
  const norm = screen.lines.map((l) => normalize(l.text));
  const weapon = findWeapon(screen.lines, norm);
  if (!weapon) return null;

  const byRef = new Map(graph.nodes.map((n) => [n.ref, n]));
  const camos: { node: GraphNode; names: string[] }[] = [];
  const add = (r: string, ...names: string[]) => {
    const node = byRef.get(r);
    if (node) camos.push({ node, names: names.map(normalize) });
  };
  for (const s of weapon.special) add(ref.special(weapon.id, s.name), s.name);
  add(ref.gold(weapon.id), "Gold");
  add(ref.platinum(weapon.id), "Platinum");
  add(ref.harmonicBreak(weapon.id), "Harmonic Break");

  // Lines that name a camo, or quote one of its challenges with a number that fits a mode.
  const anchors: Anchor[] = [];
  screen.lines.forEach((box, i) => {
    const line = norm[i]!;
    for (const c of camos) {
      if (c.names.some((n) => namesLine(line, n))) {
        anchors.push({ box, node: c.node });
        continue;
      }
      if (c.node.criteria.kind !== "challenge") continue;
      const { text } = c.node.criteria;
      const numbers = line.split(" ").filter((w) => /^\d+$/.test(w));
      const modes = MODES.filter((m) => {
        const t = text[m];
        if (!t) return false;
        const words = keywords(t);
        const own = normalize(t)
          .split(" ")
          .filter((w) => /^\d+$/.test(w));
        // The pack paraphrases the game, so a word matches on its stem: HEADSHOT for HEADSHOTS.
        const lineWords = line.split(" ");
        const has = (w: string) => {
          const stem = w.slice(0, Math.max(4, w.length - 2));
          return lineWords.some((lw) => lw.startsWith(stem));
        };
        return words.length > 0 && words.every(has) && own.every((n) => numbers.includes(n));
      });
      if (modes.length) anchors.push({ box, node: c.node, modes });
    }
  });

  const fields: ReadField[] = [];
  const notes: string[] = [];
  const hint = modeHint(norm);

  // Each counter goes to the nearest anchor above or beside it; each anchor takes one counter.
  const counters = screen.counters.filter((c) => COUNTER.test(c.text));
  const pairs: { a: Anchor; c: OcrCounter; d: number }[] = [];
  for (const a of anchors)
    for (const c of counters) {
      const dy = c.y - a.box.y;
      const dx = c.x - a.box.x;
      if (dy < -a.box.h || dy > screen.height * 0.2) continue;
      if (dx < -screen.width * 0.05 || dx > screen.width * 0.6) continue;
      pairs.push({ a, c, d: Math.hypot(dx * 0.5, dy) });
    }
  pairs.sort((p, q) => p.d - q.d);
  const usedAnchor = new Set<Anchor>();
  const usedCounter = new Set<OcrCounter>();
  const counted = new Set<string>();
  for (const { a, c } of pairs) {
    if (usedAnchor.has(a) || usedCounter.has(c)) continue;
    // A camo named and quoted on the same screen counts once: the closest pair wins.
    if (counted.has(a.node.ref)) {
      usedAnchor.add(a);
      continue;
    }
    usedAnchor.add(a);
    usedCounter.add(c);
    counted.add(a.node.ref);
    if (a.node.criteria.kind !== "challenge") continue;
    const [, xs, ys] = COUNTER.exec(c.text)!;
    const x = Number(xs);
    const y = Number(ys);
    const targets = a.node.criteria.target;
    const fit = MODES.filter((m) => targets[m] === y);
    const narrowed = a.modes ? fit.filter((m) => a.modes!.includes(m)) : fit;
    const candidates = narrowed.length ? narrowed : fit;
    const seen = `${a.box.text} ${c.text}`;
    if (!candidates.length) {
      const expected = MODES.filter((m) => targets[m])
        .map((m) => `${targets[m]} (${m})`)
        .join(", ");
      notes.push(
        `${a.node.title}: the screen counts to ${y}, the pack to ${expected}. Check the pack.`,
      );
      continue;
    }
    let mode = candidates[0]!;
    let sure = c.sure && x <= y;
    if (candidates.length > 1) {
      if (hint && candidates.includes(hint)) mode = hint;
      else sure = false;
    }
    fields.push({
      ref: a.node.ref,
      title: a.node.title,
      mode,
      count: Math.min(x, y),
      target: y,
      ...(x >= y ? { done: true } : {}),
      sure,
      seen,
    });
  }

  // A camo named with "Complete" just under it, and no counter.
  for (const a of anchors) {
    if (counted.has(a.node.ref)) continue;
    const below = screen.lines.findIndex(
      (l, i) =>
        COMPLETE.test(norm[i]!) &&
        l.y >= a.box.y &&
        l.y - a.box.y <= a.box.h * 4 &&
        Math.abs(l.x - a.box.x) <= screen.width * 0.2,
    );
    if (below < 0) continue;
    counted.add(a.node.ref);
    fields.push({
      ref: a.node.ref,
      title: a.node.title,
      done: true,
      sure: true,
      seen: `${a.box.text} ${screen.lines[below]!.text}`,
    });
  }

  // "Weapon level 23": the Military camos up to that level are done.
  norm.forEach((line, i) => {
    const m = LEVEL.exec(line);
    if (!m) return;
    const level = Number(m[2]);
    const reached = weapon.military.filter((l) => l <= level).length;
    if (!reached) return;
    const r = ref.military(weapon.id, reached);
    fields.push({
      ref: r,
      title: byRef.get(r)?.title ?? r,
      done: true,
      // "Level 23" alone may be the player's level; only "Weapon level" is taken as sure.
      sure: Boolean(m[1]),
      seen: screen.lines[i]!.text,
    });
  });

  if (!fields.length && !notes.length) return null;
  return { weapon: weapon.id, weaponName: weapon.name, fields, notes };
}
