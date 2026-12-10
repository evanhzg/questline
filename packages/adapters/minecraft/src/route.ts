// The pathfinder (5.4): from a goal and what the player has done, the quests to do next, in an order
// that respects the quest book's dependencies. Pure: the app loads the book and the progress.
//
//   1. the goal gives the quests that are wanted (the whole book, a chapter, or one quest and what it needs)
//   2. the frontier is every wanted quest whose dependencies are met
//   3. each quest costs minutes: its tasks' defaults, times the player's own pace in that chapter
//   4. a quest is worth itself plus the wanted quests it opens; the best value per minute goes first,
//      with a nudge to stay in the chapter just worked on
//
// Quests the player set aside count as met for what depends on them, and are never routed.

export type Goal =
  { kind: "all" } | { kind: "chapter"; chapter: string } | { kind: "quest"; quest: string };

export const goalString = (g: Goal): string =>
  g.kind === "all" ? "all" : g.kind === "chapter" ? `chapter:${g.chapter}` : `quest:${g.quest}`;

/** "all", "chapter:<id>" or "quest:<16 hex digits>"; anything else is null. */
export function parseGoal(s: string): Goal | null {
  if (s === "all") return { kind: "all" };
  const [kind, id, ...rest] = s.split(":");
  if (rest.length || !id) return null;
  if (kind === "chapter" && /^[0-9A-Za-z_-]{1,64}$/.test(id)) return { kind, chapter: id };
  if (kind === "quest" && /^[0-9A-Fa-f]{16}$/.test(id)) return { kind, quest: id.toUpperCase() };
  return null;
}

/** What the route needs to know of a quest. */
export type RouteQuest = {
  id: string;
  chapter: string;
  dependencies: string[];
  requirement: string;
  minRequired?: number;
  hidden?: string;
  optional: boolean;
  tasks: { type: string; count?: number }[];
};

/** Minutes a task takes before the player's pace is known. A rough guide, not a promise. */
export function taskMinutes(t: { type: string; count?: number }): number {
  const n = Math.max(1, t.count ?? 1);
  switch (t.type) {
    case "checkmark":
      return 1;
    case "item":
      return Math.min(30, 1 + Math.ceil(n / 16));
    case "kill":
      return Math.min(40, 2 + Math.ceil(n / 4));
    case "xp":
      return Math.min(30, 3 + Math.ceil(n / 100));
    case "dimension":
    case "advancement":
    case "observation":
      return 5;
    case "structure":
    case "biome":
    case "location":
      return 10;
    case "forge_energy":
    case "fluid":
      return 8;
    default:
      return 5;
  }
}

/** A quest's default minutes: its required tasks added up, at least one. */
export const questMinutes = (q: Pick<RouteQuest, "tasks">): number =>
  Math.max(
    1,
    q.tasks.reduce((sum, t) => sum + taskMinutes(t), 0),
  );

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Gaps shorter than this are a batch (a save read, or taps in a row); longer than this is a break. */
const GAP_MIN_MS = 30_000;
const GAP_MAX_MS = 90 * 60_000;
const MIN_GAPS = 5;
const FACTOR_RANGE = [0.25, 4] as const;

export type Pace = {
  /** Chapter id to a multiplier on the default minutes; above 1 is slower than the guide. */
  byChapter: Record<string, number>;
  /** The same over all chapters, for chapters with too few completions; null when unknown. */
  overall: number | null;
};

/**
 * How fast the player really goes: for each chapter, the median time between their completions (breaks
 * over 90 minutes and batches under 30 seconds left out) against the median default minutes of the
 * quests finished. At least five gaps are needed, and the factor stays between 0.25 and 4.
 */
export function paceFactors(
  finished: { id: string; chapter: string; at: number }[],
  minutesOf: (id: string) => number,
): Pace {
  const factor = (rows: typeof finished): number | null => {
    const sorted = [...rows].sort((a, b) => a.at - b.at);
    const gaps: number[] = [];
    const guide: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i]!.at - sorted[i - 1]!.at;
      if (gap < GAP_MIN_MS || gap > GAP_MAX_MS) continue;
      gaps.push(gap / 60_000);
      guide.push(minutesOf(sorted[i]!.id));
    }
    if (gaps.length < MIN_GAPS) return null;
    const f = median(gaps) / median(guide);
    return Math.min(FACTOR_RANGE[1], Math.max(FACTOR_RANGE[0], f));
  };
  const byChapter: Record<string, number> = {};
  const chapters = new Map<string, typeof finished>();
  for (const f of finished) chapters.set(f.chapter, [...(chapters.get(f.chapter) ?? []), f]);
  for (const [chapter, rows] of chapters) {
    const f = factor(rows);
    if (f !== null) byChapter[chapter] = f;
  }
  return { byChapter, overall: factor(finished) };
}

export type RouteStep = {
  quest: string;
  chapter: string;
  /** Estimated minutes for this quest, with the player's pace. */
  minutes: number;
  /** Minutes from now to the end of this quest, in route order. */
  after: number;
  /** Wanted quests this one opens, which is what puts it ahead of the rest. */
  unlocks: number;
  /** The route cannot reach it: something it waits on is neither done nor on the route. */
  blocked?: boolean;
};

export type RouteInput = {
  /** Every quest of the book, in the book's order (chapter by chapter). */
  quests: RouteQuest[];
  goal: Goal;
  done: ReadonlySet<string>;
  skipped: ReadonlySet<string>;
  pace?: Pace;
  /** At most this many steps; the totals still cover the whole route. */
  limit?: number;
};

export type Route = {
  steps: RouteStep[];
  /** Quests left on the route, and their minutes in all. */
  remaining: number;
  minutes: number;
};

/** A quest's dependencies are met: all of them, one of them, or the pack's minimum. */
export function metBy(
  q: Pick<RouteQuest, "dependencies" | "requirement" | "minRequired">,
  sat: Pick<ReadonlySet<string>, "has">,
) {
  const deps = q.dependencies;
  if (!deps.length) return true;
  const have = deps.filter((d) => sat.has(d)).length;
  if (q.requirement.startsWith("one_")) return have >= 1;
  if (q.minRequired && q.minRequired < deps.length) return have >= q.minRequired;
  return have === deps.length;
}

export function buildRoute(input: RouteInput): Route {
  const { goal, done, skipped } = input;
  const byId = new Map(input.quests.map((q, order) => [q.id, { q, order }]));
  const sat = new Set([...done, ...skipped]);
  // A dependency the book does not have cannot be done, so it never holds a quest back.
  for (const { q } of byId.values()) for (const d of q.dependencies) if (!byId.has(d)) sat.add(d);
  const factorOf = (chapter: string) => input.pace?.byChapter[chapter] ?? input.pace?.overall ?? 1;
  const minutesOf = (id: string) => {
    const q = byId.get(id)!.q;
    return Math.max(1, Math.round(questMinutes(q) * factorOf(q.chapter)));
  };

  // 1. What the goal wants. A quest goal pulls in what it needs, taking the cheapest way where the book
  // lets the player choose (one of, or a minimum of, its dependencies).
  const wanted = new Set<string>();
  const want = (id: string) => {
    const entry = byId.get(id);
    if (!entry || sat.has(id) || wanted.has(id)) return;
    wanted.add(id);
    const q = entry.q;
    const open = q.dependencies.filter((d) => !sat.has(d) && byId.has(d));
    const have = q.dependencies.length - open.length;
    const cheapest = (n: number) =>
      [...open]
        .sort((a, b) => minutesOf(a) - minutesOf(b) || byId.get(a)!.order - byId.get(b)!.order)
        .slice(0, n);
    if (q.requirement.startsWith("one_")) {
      if (have === 0) cheapest(1).forEach(want);
    } else if (q.minRequired && q.minRequired < q.dependencies.length) {
      cheapest(Math.max(0, q.minRequired - have)).forEach(want);
    } else {
      open.forEach(want);
    }
  };
  if (goal.kind === "quest") want(goal.quest);
  else
    for (const { q } of byId.values()) {
      if (q.optional || q.hidden === "invisible") continue;
      if (goal.kind === "chapter" && q.chapter !== goal.chapter) continue;
      want(q.id);
    }

  // 2 to 4. Walk the book's dependencies, always taking the best value per minute from the frontier.
  const opens = new Map<string, string[]>();
  for (const id of wanted)
    for (const d of byId.get(id)!.q.dependencies)
      if (wanted.has(d)) opens.set(d, [...(opens.get(d) ?? []), id]);
  const picked = new Set<string>();
  const frontier = new Set([...wanted].filter((id) => metBy(byId.get(id)!.q, sat)));
  const unlocksOf = (id: string) => (opens.get(id) ?? []).filter((d) => !picked.has(d)).length;
  const steps: RouteStep[] = [];
  let clock = 0;
  let last = "";
  const take = (id: string, blocked = false) => {
    picked.add(id);
    const minutes = minutesOf(id);
    clock += minutes;
    const chapter = byId.get(id)!.q.chapter;
    steps.push({
      quest: id,
      chapter,
      minutes,
      after: clock,
      unlocks: unlocksOf(id),
      ...(blocked ? { blocked: true } : {}),
    });
    last = chapter;
  };
  while (frontier.size) {
    let best = "";
    let bestScore = -1;
    for (const id of frontier) {
      const e = byId.get(id)!;
      const score = ((1 + unlocksOf(id)) / minutesOf(id)) * (e.q.chapter === last ? 1.25 : 1);
      if (score > bestScore || (score === bestScore && e.order < byId.get(best)!.order)) {
        best = id;
        bestScore = score;
      }
    }
    frontier.delete(best);
    take(best);
    sat.add(best);
    for (const d of opens.get(best) ?? [])
      if (!picked.has(d) && !frontier.has(d) && metBy(byId.get(d)!.q, sat)) frontier.add(d);
  }
  // What is left waits on a quest outside the goal that the book will not give a way round.
  for (const { q } of byId.values()) if (wanted.has(q.id) && !picked.has(q.id)) take(q.id, true);

  return {
    steps: input.limit === undefined ? steps : steps.slice(0, input.limit),
    remaining: steps.length,
    minutes: clock,
  };
}
