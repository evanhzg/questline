// The tailored walkthrough (5.10): the default walkthrough (5.6) rewritten for one player, from their real
// progress and what Questline Link reports about them (5.9). Pure: the store loads the data.
//
// Rules first, for every player and on every look, with no AI:
//   order      the steps follow the player's route (5.4): their goal, their pace, value per minute
//   left out   steps already done, steps the player set aside, and steps outside their goal
//   optional   an optional step sits beside the route's step before it in its chapter, after what it needs
//   materials  each item to bring shows how many the player holds (their inventory, tags resolved)
//
// Then the AI's changes, from the runner's `tailor` job (owner's choice: applied at once once they pass
// `checkTailor`, each one undoable): skip a step (in this view only: its quests stay on the route, in
// /ql next and in the book), move a step before another, add a step of its own, or add a note to a step.
import { humanize } from "./book";
import { metBy, type RouteQuest, type RouteStep } from "./route";
import {
  DETAIL_KINDS,
  fingerprint,
  textProblem,
  type BringItem,
  type DetailKind,
  type Walkthrough,
  type WalkthroughChapter,
  type WalkthroughStep,
} from "./walkthrough";

/** The `kind` of a tailored-walkthrough proposal's ops. */
export const TAILOR_PROPOSAL = "atmons-tailor";

export const TAILOR_LIMITS = {
  /** Steps the AI is shown, and the only ones it may change. */
  window: 15,
  /** Changes one run may make, in all and by kind: the run's change budget. */
  changes: 12,
  skip: 5,
  move: 5,
  add: 3,
  note: 8,
  notesPerStep: 2,
  /** Added steps in force at once, over all runs. */
  activeAdds: 10,
  reason: 200,
  title: [4, 80] as const,
  lines: [1, 6] as const,
  line: 200,
  noteText: 300,
  bring: 8,
  count: 100_000,
  key: 60,
};

/** When the runner asks the AI again: this many quests done since, or a new chapter, place or items. */
export const TAILOR_DUE = { quests: 5, gapMs: 2 * 3_600_000 };

export type TailorChange =
  | { op: "skip"; step: string; reason: string }
  | { op: "move"; step: string; before: string; reason: string }
  | {
      op: "add";
      /** Lower-case words joined by dashes, unique for the account and pack. */
      key: string;
      /** The step it comes after. */
      after: string;
      title: string;
      do: string[];
      bring: { item: string; count: number }[];
      reason: string;
    }
  | { op: "note"; step: string; kind: DetailKind; text: string };

/** What a tailor proposal holds: the changes that passed, applied at once (autonomy L2). */
export type TailorOps = {
  kind: typeof TAILOR_PROPOSAL;
  packId: string;
  /** The linked player whose situation it was written for. */
  player?: { uuid: string; name: string };
  changes: TailorChange[];
  rejected: string[];
  /** Changes the player undid, by index. */
  undone?: number[];
  /** Added steps the player marked done, by index. */
  finished?: number[];
};

export const asTailorOps = (v: unknown): TailorOps | null => {
  const o = v as TailorOps | null;
  return o &&
    typeof o === "object" &&
    o.kind === TAILOR_PROPOSAL &&
    typeof o.packId === "string" &&
    Array.isArray(o.changes)
    ? o
    : null;
};

export const isTailorProposal = (v: unknown) => asTailorOps(v) !== null;

/** Where a change is kept: its proposal and its place there. */
export type ChangeRef = { proposal: string; index: number };
export type ActiveChange = { ref: ChangeRef; change: TailorChange };

/** The id an added step goes by. */
export const addedId = (key: string) => `ai:${key}`;
const isAdded = (id: string) => id.startsWith("ai:");

/**
 * The AI's changes still in force for a pack, oldest first: not undone, and added steps not marked done.
 * Also every key an added step has used, so a key is never given twice.
 */
export function activeChanges(
  rows: { id: string; ops: unknown }[],
  packId: string,
): { active: ActiveChange[]; keys: Set<string> } {
  const active: ActiveChange[] = [];
  const keys = new Set<string>();
  for (const r of rows) {
    const ops = asTailorOps(r.ops);
    if (!ops || ops.packId !== packId) continue;
    const off = new Set([...(ops.undone ?? []), ...(ops.finished ?? [])]);
    ops.changes.forEach((change, index) => {
      if (change.op === "add") keys.add(change.key);
      if (!off.has(index)) active.push({ ref: { proposal: r.id, index }, change });
    });
  }
  return { active, keys };
}

// --- What the player holds ----------------------------------------------------------------------

const ITEM_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const FILTER_PART = /(item_tag|item|mod|block_tag)\(([^()]+)\)/g;

/** The item tags an FTB filter names ("or(item_tag(c:ingots/iron))" names "c:ingots/iron"). */
export function filterTags(item: string): string[] {
  if (ITEM_ID.test(item)) return [];
  return [...item.matchAll(FILTER_PART)]
    .filter(([, kind]) => kind === "item_tag")
    .map(([, , arg]) => arg!.replace(/^#/, ""));
}

/**
 * How many of a thing to bring the player holds: an item id, or an FTB filter of items, item tags and
 * mods taken as "any of". Null when it cannot be told: a block tag, an "and" or "not" filter, or a tag
 * the server's export (5.9) has not given.
 */
export function haveCount(
  item: string,
  inventory: Readonly<Record<string, number>>,
  tags: ReadonlyMap<string, readonly string[]> = new Map(),
): number | null {
  if (ITEM_ID.test(item)) return inventory[item] ?? 0;
  if (/\b(and|not)\(/.test(item)) return null;
  const parts = [...item.matchAll(FILTER_PART)];
  if (!parts.length) return null;
  const ids = new Set<string>();
  const mods = new Set<string>();
  for (const [, kind, arg] of parts) {
    if (kind === "item") ids.add(arg!);
    else if (kind === "mod") mods.add(arg!);
    else if (kind === "item_tag") {
      const list = tags.get(arg!.replace(/^#/, ""));
      if (!list) return null;
      for (const x of list) ids.add(x);
    } else return null;
  }
  let n = 0;
  for (const [id, count] of Object.entries(inventory))
    if (ids.has(id) || mods.has(id.split(":")[0]!)) n += count;
  return n;
}

// --- The tailored walkthrough ---------------------------------------------------------------------

export type StepTailoring = {
  /** For each item to bring, in order: how many the player holds; null when not known or not shared. */
  have: (number | null)[];
  /** The player holds everything the step asks them to bring. */
  ready: boolean;
  /** The route cannot reach it yet: something it waits on is neither done nor on the route. */
  blocked?: boolean;
  /** The AI moved it here. */
  moved?: { ref: ChangeRef; reason: string };
  /** The AI added it: it has no quests, and is done when the player says so. */
  added?: { ref: ChangeRef; reason: string };
  /** The AI's notes for this player, each undoable. */
  notes: { ref: ChangeRef; kind: DetailKind; text: string }[];
};

export type TailoredStep = WalkthroughStep & { chapter: string; tailor: StepTailoring };

/** A run of steps of one chapter, in the player's order: a chapter can come back later in the route. */
export type TailoredSegment = Omit<WalkthroughChapter, "steps"> & {
  /** The chapter's id in the book; `id` is the segment's own. */
  chapterId: string;
  steps: TailoredStep[];
};

export type TailoredWalkthrough = {
  packVersion?: string;
  segments: TailoredSegment[];
  /** Steps the AI skipped for this player, with its reason. */
  skipped: { step: TailoredStep; ref: ChangeRef; reason: string }[];
  counts: {
    /** Steps to go, and their minutes (optional ones left out of the minutes). */
    steps: number;
    minutes: number;
    /** Steps done already. */
    done: number;
    /** Steps not done but outside the goal, or set aside. */
    outside: number;
    /** The AI's changes in force, and those whose step is done or gone. */
    ai: number;
    stale: number;
  };
};

export type TailorInput = {
  walkthrough: Walkthrough;
  /** Every quest of the book (for what a step needs). */
  quests: RouteQuest[];
  /** The player's whole route (`buildRoute` with no limit). */
  route: RouteStep[];
  done: ReadonlySet<string>;
  /** What the player holds, by item id; null when not shared. */
  inventory: Readonly<Record<string, number>> | null;
  tags?: ReadonlyMap<string, readonly string[]>;
  /** The AI's changes in force, oldest first (`activeChanges`). */
  changes?: ActiveChange[];
};

type Entry = { step: TailoredStep; chapter: WalkthroughChapter; rank: number; order: number };

function tailoring(
  bring: BringItem[],
  inventory: TailorInput["inventory"],
  tags: TailorInput["tags"],
): StepTailoring {
  const have = bring.map((b) => (inventory ? haveCount(b.item, inventory, tags) : null));
  return {
    have,
    ready: bring.length > 0 && bring.every((b, i) => (have[i] ?? -1) >= b.count),
    notes: [],
  };
}

/**
 * Quests in the list that come before what they need, given the quests done. Quests that are neither
 * done nor in the list never hold one back (outside the goal, set aside, or skipped in this view).
 */
export function orderViolations(
  steps: Pick<WalkthroughStep, "quests">[],
  quests: ReadonlyMap<string, RouteQuest>,
  done: ReadonlySet<string>,
): Set<string> {
  const pending = new Set<string>();
  for (const s of steps) for (const q of s.quests) if (!done.has(q)) pending.add(q);
  const passed = new Set<string>();
  const sat = { has: (d: string) => done.has(d) || !pending.has(d) || passed.has(d) };
  const out = new Set<string>();
  for (const s of steps)
    for (const q of s.quests) {
      if (done.has(q)) continue;
      const rq = quests.get(q);
      if (rq && !metBy(rq, sat)) out.add(q);
      passed.add(q);
    }
  return out;
}

const subset = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));

/** The list with item `from` put just before item `before`. */
function moveBefore<T>(list: T[], from: number, before: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(from < before ? before - 1 : before, 0, item!);
  return out;
}

function addedStep(
  c: Extract<TailorChange, { op: "add" }>,
  ref: ChangeRef,
  chapter: string,
  inventory: TailorInput["inventory"],
  tags: TailorInput["tags"],
): TailoredStep {
  const bring = c.bring.map((b) => ({
    item: b.item,
    name: humanize(b.item),
    count: b.count,
    source: "ai" as const,
  }));
  return {
    id: addedId(c.key),
    title: c.title,
    quests: [],
    optional: false,
    do: c.do.map((text) => ({ quest: "", text })),
    why: [c.reason],
    bring,
    minutes: 0,
    details: [],
    sig: fingerprint(JSON.stringify([c.title, c.do])),
    chapter,
    tailor: { ...tailoring(bring, inventory, tags), added: { ref, reason: c.reason } },
  };
}

export function tailorWalkthrough(input: TailorInput): TailoredWalkthrough {
  const { walkthrough, done, inventory, tags } = input;
  const qById = new Map(input.quests.map((q) => [q.id, q]));
  const rank = new Map(input.route.map((s, i) => [s.quest, i]));
  const blocked = new Set(input.route.filter((s) => s.blocked).map((s) => s.quest));
  let doneSteps = 0;
  let outside = 0;
  let order = 0;
  const entries: Entry[] = [];

  for (const chapter of walkthrough.chapters) {
    const rows = chapter.steps.map((step) => {
      const open = step.quests.filter((q) => !done.has(q));
      const ranks = open.map((q) => rank.get(q)).filter((r): r is number => r !== undefined);
      return {
        step,
        open,
        order: order++,
        rank: ranks.length ? Math.min(...ranks) : undefined,
        isDone: step.quests.length > 0 && open.length === 0,
      };
    });
    rows.forEach((row, i) => {
      if (row.isDone) {
        doneSteps++;
        return;
      }
      let r = row.rank;
      if (r === undefined) {
        // Off the route: kept only when optional and its chapter is still on the route.
        const before = rows
          .slice(0, i)
          .reverse()
          .find((x) => !x.isDone && x.rank !== undefined);
        const after = rows.slice(i + 1).find((x) => !x.isDone && x.rank !== undefined);
        if (!row.step.optional || (!before && !after)) {
          outside++;
          return;
        }
        // After the route's step before it (or just ahead of the one after), and after what it needs.
        const needs = row.open
          .flatMap((q) => qById.get(q)?.dependencies ?? [])
          .map((d) => rank.get(d))
          .filter((x): x is number => x !== undefined);
        r = Math.max(before ? before.rank! : after!.rank! - 1, ...needs) + 0.5;
      }
      const step: TailoredStep = {
        ...row.step,
        chapter: chapter.id,
        tailor: {
          ...tailoring(row.step.bring, inventory, tags),
          ...(row.open.some((q) => blocked.has(q)) ? { blocked: true } : {}),
        },
      };
      entries.push({ step, chapter, rank: r, order: row.order });
    });
  }
  entries.sort((a, b) => a.rank - b.rank || a.order - b.order);

  // The AI's changes, oldest first. One whose step is done or gone no longer applies.
  let list = entries;
  const chapters = new Map(walkthrough.chapters.map((c) => [c.id, c]));
  const skipped: TailoredWalkthrough["skipped"] = [];
  let ai = 0;
  let stale = 0;
  const at = (id: string) => list.findIndex((e) => e.step.id === id);
  for (const { ref, change: c } of input.changes ?? []) {
    if (c.op === "add") {
      if (at(addedId(c.key)) >= 0) continue;
      const i = at(c.after);
      const anchor = list[i] ?? list[0];
      const chapter = anchor?.chapter ?? walkthrough.chapters[0];
      if (!chapter) continue;
      const step = addedStep(c, ref, anchor?.step.chapter ?? chapter.id, inventory, tags);
      list = [
        ...list.slice(0, i + 1),
        { step, chapter, rank: -1, order: -1 },
        ...list.slice(i + 1),
      ];
      ai++;
      continue;
    }
    const i = at(c.step);
    if (i < 0) {
      stale++;
      continue;
    }
    const e = list[i]!;
    if (c.op === "skip") {
      skipped.push({ step: e.step, ref, reason: c.reason });
      list = list.filter((_, k) => k !== i);
    } else if (c.op === "note") {
      e.step.tailor.notes.push({ ref, kind: c.kind, text: c.text });
    } else {
      const j = at(c.before);
      if (j < 0 || j === i) {
        stale++;
        continue;
      }
      const next = moveBefore(list, i, j);
      // A move that would put a quest before what it needs no longer holds (the route changed).
      const steps = (l: Entry[]) => l.map((x) => x.step);
      if (
        !subset(
          orderViolations(steps(next), qById, done),
          orderViolations(steps(list), qById, done),
        )
      ) {
        stale++;
        continue;
      }
      e.step.tailor.moved = { ref, reason: c.reason };
      list = next;
    }
    ai++;
  }

  // Runs of one chapter become segments.
  const segments: TailoredSegment[] = [];
  const seen = new Set<string>();
  for (const e of list) {
    const id = e.step.chapter;
    const last = segments[segments.length - 1];
    if (last && last.chapterId === id) {
      last.steps.push(e.step);
      continue;
    }
    const c = chapters.get(id) ?? e.chapter;
    const first = !seen.has(id);
    seen.add(id);
    segments.push({
      id: `${id}~${segments.length}`,
      chapterId: id,
      title: c.title,
      ...(c.subtitle ? { subtitle: c.subtitle } : {}),
      group: c.group,
      ...(c.groupTitle ? { groupTitle: c.groupTitle } : {}),
      position: segments.length,
      intro: first ? c.intro : "",
      needs: [],
      minutes: 0,
      quests: 0,
      steps: [e.step],
      details: first ? c.details : [],
      items: c.items,
    });
  }
  let minutes = 0;
  for (const s of segments) {
    s.minutes = s.steps.filter((x) => !x.optional).reduce((n, x) => n + x.minutes, 0);
    s.quests = s.steps.reduce((n, x) => n + x.quests.filter((q) => !done.has(q)).length, 0);
    minutes += s.minutes;
  }

  return {
    ...(walkthrough.packVersion ? { packVersion: walkthrough.packVersion } : {}),
    segments,
    skipped,
    counts: { steps: list.length, minutes, done: doneSteps, outside, ai, stale },
  };
}

/** The steps in the player's order. */
export const tailoredSteps = (t: Pick<TailoredWalkthrough, "segments">) =>
  t.segments.flatMap((s) => s.steps);

// --- When to ask the AI again ---------------------------------------------------------------------

/** What the runner compares between runs. */
export type TailorBasis = {
  /** Quests done. */
  done: number;
  /** The chapter of the first step to do. */
  chapter: string | null;
  dimension: string | null;
  /** How much the player holds of what the next steps ask for, as a fingerprint. */
  items: string;
};

export function tailorBasis(
  t: TailoredWalkthrough,
  done: number,
  dimension: string | null,
): TailorBasis {
  const next = tailoredSteps(t).slice(0, 5);
  return {
    done,
    chapter: next[0]?.chapter ?? null,
    dimension,
    items: fingerprint(
      JSON.stringify(
        next.map((s) => s.bring.map((b, i) => [b.item, Math.min(b.count, s.tailor.have[i] ?? -1)])),
      ),
    ),
  };
}

/** Why the AI should look again, or null when nothing it would care about has moved. */
export function tailorDue(prev: TailorBasis | null, now: TailorBasis): string | null {
  if (!prev) return "first look";
  if (now.done >= prev.done + TAILOR_DUE.quests) return `${now.done - prev.done} quests done`;
  if (now.chapter !== prev.chapter) return "a new chapter";
  if (now.dimension !== prev.dimension) return "a new dimension";
  if (now.items !== prev.items) return "items for the next steps changed";
  return null;
}

// --- What the AI is given ------------------------------------------------------------------------

/** A text the AI reads, cut. */
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export type TailorPlayer = {
  name: string;
  dimension: string | null;
  pokedex: { seen: number; caught: number } | null;
  recipes: number | null;
  /** Advancements per mod: the tech milestones. */
  milestones: { mod: string; count: number }[];
};

/**
 * The next steps as the AI reads them, with what the player holds, what it already changed, and who the
 * player is. `window` is the step ids it may change.
 */
export function tailorInput(
  t: TailoredWalkthrough,
  o: {
    goal: string;
    player: TailorPlayer | null;
    inventory: Readonly<Record<string, number>> | null;
    names: (item: string) => string;
    changes: ActiveChange[];
    /** Quests done, and the player's pace against the guide (1 is the guide). */
    done: number;
    pace: number | null;
  },
) {
  const steps = tailoredSteps(t).slice(0, TAILOR_LIMITS.window);
  const titles = new Map(tailoredSteps(t).map((s) => [s.id, s.title]));
  for (const s of t.skipped) titles.set(s.step.id, s.step.title);
  const chapterTitles = new Map(t.segments.map((g) => [g.chapterId, g.title]));
  const have = (n: number | null) =>
    n === null ? "not known" : n === 0 ? "you have none" : `you have ${n.toLocaleString("en-US")}`;

  // What the player holds that matters here: what these steps ask for and their chapters name, then
  // what they hold most of.
  const inventory: { item: string; name: string; count: number }[] = [];
  if (o.inventory) {
    const wanted = new Set<string>();
    for (const s of steps) for (const b of s.bring) if (ITEM_ID.test(b.item)) wanted.add(b.item);
    for (const seg of t.segments.slice(0, 4)) for (const i of seg.items) wanted.add(i);
    const held = Object.entries(o.inventory);
    const relevant = held.filter(([i]) => wanted.has(i));
    const top = held
      .filter(([i]) => !wanted.has(i))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 30);
    for (const [item, count] of [...relevant.slice(0, 60), ...top])
      inventory.push({ item, name: o.names(item), count });
  }

  return {
    window: steps.map((s) => s.id),
    input: {
      goal: o.goal,
      player: o.player
        ? {
            ...o.player,
            questsDone: o.done,
            ...(o.pace !== null ? { pace: Math.round(o.pace * 100) / 100 } : {}),
          }
        : { questsDone: o.done, situation: "not shared: no linked player has reported yet" },
      steps: steps.map((s) => ({
        step: s.id,
        chapter: chapterTitles.get(s.chapter) ?? s.chapter,
        title: s.title,
        ...(s.optional ? { optional: true } : {}),
        ...(s.secret ? { secret: true } : {}),
        ...(s.tailor.added ? { addedByYou: true } : {}),
        ...(s.tailor.blocked ? { blocked: true } : {}),
        do: s.do.map((l) => cut(l.text, 200) + (l.optional ? " (optional)" : "")),
        why: s.why.map((w) => cut(w, 200)),
        bring: s.bring.map(
          (b, i) =>
            `${b.count.toLocaleString("en-US")}× ${b.name} (${b.item}): ${have(s.tailor.have[i] ?? null)}`,
        ),
        notes: [
          ...s.details.slice(0, 4).map((d) => `${d.kind}: ${cut(d.text, 300)}`),
          ...s.tailor.notes.map((n) => `${n.kind} (yours): ${n.text}`),
        ],
        minutes: s.minutes,
      })),
      inventory,
      yourChanges: o.changes.map(({ change: c }) =>
        c.op === "skip"
          ? `skip ${c.step} (${titles.get(c.step) ?? "done now"}): ${c.reason}`
          : c.op === "move"
            ? `move ${c.step} before ${c.before}: ${c.reason}`
            : c.op === "add"
              ? `add ${c.key} "${c.title}" after ${c.after}`
              : `note on ${c.step}: ${c.text}`,
      ),
      stepsLeft: t.counts.steps,
    },
  };
}

// --- The validator -------------------------------------------------------------------------------

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function titleProblem(t: string): string | null {
  const s = t.trim();
  if (s.length < TAILOR_LIMITS.title[0]) return "too short";
  if (s.length > TAILOR_LIMITS.title[1]) return "too long";
  if (s.includes("\n")) return "more than one line";
  if (/https?:\/\/|www\.|\]\(/i.test(s)) return "a link";
  if (/§|(?<!\\)&[0-9a-fk-or]|[{}<>]/i.test(s)) return "formatting codes or markup";
  return null;
}

export type TailorContext = {
  /** The tailored walkthrough as it is now, with the AI's changes in force. */
  tailored: TailoredWalkthrough;
  /** The step ids the AI was shown: the only ones it may change. */
  window: string[];
  quests: ReadonlyMap<string, RouteQuest>;
  done: ReadonlySet<string>;
  /** True for an item the pack has. */
  known: (item: string) => boolean;
  /** Keys added steps have used. */
  takenKeys: ReadonlySet<string>;
  /** Added steps in force now. */
  activeAdds: number;
};

/**
 * The AI's answer, checked against the walkthrough as it is now. A change is kept only when: its steps
 * are ones the AI was shown and still to do; a move puts no quest before what it needs; an added step
 * has a new key, plain text and only items the pack has; a note is a known kind in plain short text;
 * and the run stays within its change budget. The rest is listed in `rejected`, with why.
 */
export function checkTailor(
  ctx: TailorContext,
  given: unknown,
): { changes: TailorChange[]; rejected: string[] } {
  const changes: TailorChange[] = [];
  const rejected: string[] = [];
  const raw = (given as { changes?: unknown } | null)?.changes;
  const list = Array.isArray(raw) ? raw : [];
  let sim = tailoredSteps(ctx.tailored).map((s) => ({ id: s.id, quests: s.quests }));
  const window = new Set(ctx.window.filter((id) => sim.some((s) => s.id === id)));
  const count = { skip: 0, move: 0, add: 0, note: 0 };
  const notesOn = new Map<string, number>();
  const keys = new Set(ctx.takenKeys);
  const idx = (id: string) => sim.findIndex((s) => s.id === id);

  list.forEach((x, n) => {
    const c = (x ?? {}) as Record<string, unknown>;
    const op = c.op;
    const say = (why: string) => rejected.push(`change ${n + 1} (${String(op)}): ${why}`);
    if (changes.length >= TAILOR_LIMITS.changes)
      return say(`more than ${TAILOR_LIMITS.changes} changes`);
    if (op !== "skip" && op !== "move" && op !== "add" && op !== "note")
      return say("unknown change");
    if (count[op] >= TAILOR_LIMITS[op]) return say(`more than ${TAILOR_LIMITS[op]} of this kind`);
    const str = (k: string) => (typeof c[k] === "string" ? (c[k] as string).trim() : "");
    const inWindow = (k: string, own = false) => {
      const id = str(k);
      if (!window.has(id) || idx(id) < 0)
        return `${k} ${id || "(none)"} is not one of the steps given`;
      if (!own && isAdded(id)) return `${k} ${id} is an added step: only walkthrough steps here`;
      return null;
    };

    if (op === "note") {
      const p = inWindow("step");
      if (p) return say(p);
      const kind = c.kind as DetailKind;
      if (!DETAIL_KINDS.includes(kind)) return say(`kind ${String(c.kind)}`);
      const tp = textProblem(str("text"), TAILOR_LIMITS.noteText);
      if (tp) return say(`text: ${tp}`);
      const on = notesOn.get(str("step")) ?? 0;
      if (on >= TAILOR_LIMITS.notesPerStep)
        return say(`more than ${TAILOR_LIMITS.notesPerStep} notes on a step`);
      notesOn.set(str("step"), on + 1);
      count.note++;
      changes.push({ op, step: str("step"), kind, text: str("text") });
      return;
    }

    const rp = textProblem(str("reason"), TAILOR_LIMITS.reason);
    if (rp) return say(`reason: ${rp}`);
    const reason = str("reason");

    if (op === "skip") {
      const p = inWindow("step");
      if (p) return say(p);
      sim = sim.filter((s) => s.id !== str("step"));
      count.skip++;
      changes.push({ op, step: str("step"), reason });
      return;
    }

    if (op === "move") {
      const p = inWindow("step") ?? inWindow("before", true);
      if (p) return say(p);
      const i = idx(str("step"));
      const j = idx(str("before"));
      if (i === j) return say("a step cannot go before itself");
      const next = moveBefore(sim, i, j);
      if (
        !subset(
          orderViolations(next, ctx.quests, ctx.done),
          orderViolations(sim, ctx.quests, ctx.done),
        )
      )
        return say(`${str("step")} would come before a quest it needs`);
      sim = next;
      count.move++;
      changes.push({ op, step: str("step"), before: str("before"), reason });
      return;
    }

    // add
    const key = str("key");
    if (!KEY.test(key) || key.length > TAILOR_LIMITS.key) return say(`key ${key || "(none)"}`);
    if (keys.has(key)) return say(`key ${key} is already used`);
    if (ctx.activeAdds + count.add >= TAILOR_LIMITS.activeAdds)
      return say(`already ${TAILOR_LIMITS.activeAdds} added steps in force`);
    const p = inWindow("after", true);
    if (p) return say(p);
    const tp = titleProblem(str("title"));
    if (tp) return say(`title: ${tp}`);
    const lines = (Array.isArray(c.do) ? c.do : []).map((l) =>
      typeof l === "string" ? l.trim() : "",
    );
    if (lines.length < TAILOR_LIMITS.lines[0] || lines.length > TAILOR_LIMITS.lines[1])
      return say(`${lines.length} lines to do`);
    for (const l of lines) {
      const lp = textProblem(l, TAILOR_LIMITS.line);
      if (lp) return say(`a line to do: ${lp}`);
    }
    const bring: { item: string; count: number }[] = [];
    const rawBring = Array.isArray(c.bring) ? c.bring : [];
    if (rawBring.length > TAILOR_LIMITS.bring)
      return say(`more than ${TAILOR_LIMITS.bring} items to bring`);
    for (const b of rawBring) {
      const item = String((b as { item?: unknown })?.item ?? "");
      const n = (b as { count?: unknown })?.count;
      if (!ITEM_ID.test(item) || !ctx.known(item))
        return say(`${item || "an item"} is not an item of the pack`);
      if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > TAILOR_LIMITS.count)
        return say(`count ${String(n)} for ${item}`);
      if (bring.some((x) => x.item === item)) return say(`${item} twice`);
      bring.push({ item, count: n as number });
    }
    keys.add(key);
    const at = idx(str("after"));
    sim = [...sim.slice(0, at + 1), { id: addedId(key), quests: [] }, ...sim.slice(at + 1)];
    window.add(addedId(key));
    count.add++;
    changes.push({ op, key, after: str("after"), title: str("title"), do: lines, bring, reason });
  });
  return { changes, rejected };
}
