// The route through the All the Mons quest book (5.4): the pathfinder of @questline/minecraft run on
// the pack loaded last and the account's own progress. The goal the player picked is kept on the
// account, so the website and `/ql next` in game follow the same route. Reading the quests and the
// progress lives in @questline/minecraft/tailor-store (5.10), shared with the runner.
import { z } from "zod";
import { readPrefs } from "@questline/planner/prefs";
import { line, packTexts } from "./atmons-text";
import { asAccount, type Db } from "@questline/db";
import {
  buildRoute,
  currentPack,
  GAME_KEY,
  goalString,
  type PackContent,
} from "@questline/minecraft";
import {
  accountProgress,
  bookChapters,
  checkGoal,
  paceOf,
  readRouteQuests,
  type RouteQuests,
} from "@questline/minecraft/tailor-store";

export type Pack = { id: string; content: PackContent };
export type Step = {
  quest: string;
  title: string;
  chapter: { id: string; title: string };
  /** The quest's tasks, by name, at most five. */
  tasks: string[];
};
export type RouteStepView = Step & {
  minutes: number;
  after: number;
  unlocks: number;
  blocked?: boolean;
};

/** Chapters as the book shows them: those in no group first, then group by group. */
export const chapterOrder = bookChapters;
export { checkGoal };

// A pack's quests do not change once loaded (a new version is a new pack), so each is read once.
const loaded = new Map<string, Promise<RouteQuests>>();

export function loadQuests(db: Db, pack: Pack): Promise<RouteQuests> {
  let p = loaded.get(pack.id);
  if (!p) {
    p = readRouteQuests(db, pack);
    loaded.set(pack.id, p);
    p.catch(() => loaded.delete(pack.id));
  }
  return p;
}

export type RouteView = {
  goal: string;
  steps: RouteStepView[];
  /** Quests left on the route, and their minutes in all. */
  remaining: number;
  minutes: number;
  /** The player's pace against the guide, when their finished quests show one. */
  pace: { overall: number | null; chapters: number };
};

/** The account's route, with at most `limit` steps. The goal given wins over the one kept. */
export async function questRoute(
  db: Db,
  accountId: string,
  pack: Pack,
  opts: { goal?: string; limit?: number; lang?: string } = {},
): Promise<RouteView> {
  const all = await loadQuests(db, pack);
  const progress = await accountProgress(db, accountId, pack.id, all);
  const goal = checkGoal(pack, all, opts.goal ?? progress.goal) ?? { kind: "all" as const };
  const t = await packTexts(db, pack.id, opts.lang ?? readPrefs(progress.prefs).language);
  const pace = paceOf(all, progress.finished);
  const route = buildRoute({
    quests: all.quests,
    goal,
    done: progress.done,
    skipped: progress.skipped,
    pace,
    limit: opts.limit,
  });
  return {
    goal: goalString(goal),
    steps: route.steps.map((s) => {
      const info = all.byId.get(s.quest)!;
      return {
        quest: s.quest,
        title: line(t, `quest.${s.quest}.title`, info.title),
        chapter: {
          id: info.chapter.id,
          title: line(t, `chapter.${info.chapter.id}.title`, info.chapter.title),
        },
        tasks: info.tasks.map((x) => line(t, `task.${x.id}.title`, x.title)),
        minutes: s.minutes,
        after: s.after,
        unlocks: s.unlocks,
        ...(s.blocked ? { blocked: true } : {}),
      };
    }),
    remaining: route.remaining,
    minutes: route.minutes,
    pace: { overall: pace.overall, chapters: Object.keys(pace.byChapter).length },
  };
}

export const goalInput = z.object({ goal: z.string().max(80) }).strict();

/** Keeps the goal on the account. False when the pack has no such chapter or quest. */
export async function setGoal(
  db: Db,
  accountId: string,
  pack: Pack,
  text: string,
): Promise<boolean> {
  const goal = checkGoal(pack, await loadQuests(db, pack), text);
  if (!goal) return false;
  await asAccount(db, accountId, (tx) =>
    tx.account.update({ where: { id: accountId }, data: { atmonsGoal: goalString(goal) } }),
  );
  return true;
}

export async function currentGamePack(db: Db, gameKey = GAME_KEY): Promise<Pack | null> {
  const pack = await currentPack(db, gameKey);
  return pack ? { id: pack.id, content: pack.content as unknown as PackContent } : null;
}
