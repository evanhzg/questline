// The Test button on /settings (3.5): a few random quests that make sense together, each with a
// goal, a success criterion and a check-in question, so the notifications can be tried at once.
// No model is called and nothing is learned from your progress: these come from templates per game,
// filled with plausible numbers, and they are marked as test data so they can be cleared in one go.

export const TEST_PROJECT = "notification-test";
export const TEST_PREFIX = "Test: ";

export interface TestQuest {
  gameKey: string | null;
  title: string;
  detail: string;
  estimateMin: number;
  goal: string;
  successCriterion: string;
  checkIn: string;
}

type Make = (
  n: (lo: number, hi: number) => number,
) => Omit<TestQuest, "gameKey" | "estimateMin"> & { estimateMin?: number };

const BY_GAME: Record<string, Make[]> = {
  mw4: [
    (n) => {
      const left = n(8, 20);
      return {
        title: "Gold on the second SMG",
        detail: "Longshot kills with the SMG you are leveling.",
        goal: `${left} longshot kills left on the SMG`,
        successCriterion: `The longshot counter drops by ${left}`,
        checkIn: "How many longshots did you land, and with which map?",
      };
    },
    (n) => ({
      title: "Camo grind: headshots",
      detail: "Headshot kills in a mode with short fights.",
      goal: `${n(15, 40)} headshots in Team Deathmatch`,
      successCriterion: "The headshot counter has moved on the camo screen",
      checkIn: "Did the counter move as much as you counted?",
    }),
  ],
  cs2: [
    (n) => ({
      title: "Mirage A smokes",
      detail: "Practice the three A-site smokes from retakes.",
      goal: `${n(5, 10)} lineups in a row on Mirage without a miss`,
      successCriterion: "All the smokes land on the mark in one run",
      checkIn: "Which smoke still fails, and from where?",
      estimateMin: 30,
    }),
    (n) => ({
      title: "FACEIT warm-up and two matches",
      detail: "Warm up on a deathmatch server, then queue.",
      goal: `Play ${n(1, 3)} match(es), focus on opening duels on CT`,
      successCriterion: "Opening duels logged for each match",
      checkIn: "How did the opening duels go on CT?",
      estimateMin: 90,
    }),
  ],
  minecraft: [
    (n) => ({
      title: "Next chapter of the quest line",
      detail: "Follow the current chapter's quests.",
      goal: `The next ${n(2, 5)} quests of the current chapter`,
      successCriterion: "The chapter's quest list shows them complete",
      checkIn: "Which quest took the longest, and what was missing?",
    }),
  ],
  gta6: [
    (n) => ({
      title: "Move the 100% route forward",
      detail: "Pick the cheapest uncompleted line of the completion page.",
      goal: `Finish ${n(2, 4)} items from the closest completion line`,
      successCriterion: "That line's count goes up on /gta6",
      checkIn: "What did the stats screen say after you finished?",
      estimateMin: 90,
    }),
  ],
};

const GENERIC: Make[] = [
  (n) => ({
    title: "A focused session",
    detail: "One clear objective for the whole block.",
    goal: `Make progress on one open task for ${n(2, 4) * 15} minutes`,
    successCriterion: "One task moved forward",
    checkIn: "What moved, and what is next?",
  }),
];

/** `count` quests, spread over the games given (or generic ones), picked with `rnd` (0 to 1). */
export function testQuests(
  games: string[],
  count: number,
  rnd: () => number = Math.random,
): TestQuest[] {
  const n = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const pool: { gameKey: string | null; make: Make }[] = [];
  for (const g of games) for (const make of BY_GAME[g] ?? []) pool.push({ gameKey: g, make });
  if (!pool.length) for (const make of GENERIC) pool.push({ gameKey: null, make });
  // Shuffled, then dealt out without repeating a template until the pool runs dry.
  const order = pool
    .map((p, i) => ({ p, k: rnd() + i * 0 }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.p);
  const out: TestQuest[] = [];
  for (let i = 0; i < count; i++) {
    const { gameKey, make } = order[i % order.length]!;
    const q = make(n);
    out.push({ ...q, gameKey, estimateMin: q.estimateMin ?? 60, title: TEST_PREFIX + q.title });
  }
  return out;
}
