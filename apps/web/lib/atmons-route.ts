// The route through the All the Mons quest book (5.4): the pathfinder of @questline/minecraft run on
// the pack loaded last and the account's own progress. The goal the player picked is kept on the
// account, so the website and `/ql next` in game follow the same route.
import { z } from "zod";
import { readPrefs } from "@questline/planner/prefs";
import { line, packTexts } from "./atmons-text";
import { asAccount, type Db } from "@questline/db";
import {
  buildRoute,
  currentPack,
  GAME_KEY,
  goalString,
  paceFactors,
  parseGoal,
  questMinutes,
  questOf,
  QUEST_REF,
  type ChapterContent,
  type Goal,
  type PackContent,
  type QuestCriteria,
  type RouteQuest,
} from "@questline/minecraft";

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
export function chapterOrder(content: Pick<PackContent, "groups" | "chapters">): ChapterContent[] {
  const groups = ["", ...content.groups.map((g) => g.id)];
  return groups.flatMap((g) => content.chapters.filter((c) => c.group === g));
}

type Loaded = {
  quests: RouteQuest[];
  byId: Map<
    string,
    { title: string; tasks: { id: string; title: string }[]; chapter: ChapterContent }
  >;
};

// A pack's quests do not change once loaded (a new version is a new pack), so each is read once.
const loaded = new Map<string, Promise<Loaded>>();

function loadQuests(db: Db, pack: Pack): Promise<Loaded> {
  let p = loaded.get(pack.id);
  if (!p) {
    p = read(db, pack);
    loaded.set(pack.id, p);
    p.catch(() => loaded.delete(pack.id));
  }
  return p;
}

async function read(db: Db, pack: Pack): Promise<Loaded> {
  const nodes = await db.node.findMany({
    where: { packId: pack.id, packRef: { startsWith: QUEST_REF } },
    select: { packRef: true, title: true, criteria: true },
  });
  const nodeOf = new Map(nodes.map((n) => [questOf(n.packRef)!, n]));
  const quests: RouteQuest[] = [];
  const byId: Loaded["byId"] = new Map();
  for (const chapter of chapterOrder(pack.content)) {
    const optional = new Set(chapter.optional);
    for (const id of chapter.quests) {
      const n = nodeOf.get(id);
      if (!n || byId.has(id)) continue;
      const c = n.criteria as unknown as QuestCriteria;
      const tasks = c.tasks.filter((t) => !t.optional);
      quests.push({
        id,
        chapter: chapter.id,
        dependencies: c.dependencies,
        requirement: c.requirement,
        ...(c.minRequired ? { minRequired: c.minRequired } : {}),
        ...(c.hidden ? { hidden: c.hidden } : {}),
        optional: optional.has(id) || c.optional,
        tasks: tasks.map((t) => ({ type: t.type, ...(t.count ? { count: t.count } : {}) })),
      });
      byId.set(id, {
        title: n.title,
        tasks: c.tasks.slice(0, 5).map((t) => ({ id: t.id, title: t.title })),
        chapter,
      });
    }
  }
  return { quests, byId };
}

/** The goal as a string, if it names something the pack has. */
export function checkGoal(pack: Pack, loadedQuests: Loaded | null, text: string): Goal | null {
  const goal = parseGoal(text);
  if (!goal) return null;
  if (goal.kind === "chapter")
    return pack.content.chapters.some((c) => c.id === goal.chapter) ? goal : null;
  if (goal.kind === "quest") return loadedQuests?.byId.has(goal.quest) ? goal : null;
  return goal;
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
  const [account, rows, all] = await Promise.all([
    asAccount(db, accountId, (tx) =>
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { atmonsGoal: true, prefs: true },
      }),
    ),
    asAccount(db, accountId, (tx) =>
      tx.progress.findMany({
        where: {
          accountId,
          state: { in: ["done", "skipped"] },
          node: { packId: pack.id, packRef: { startsWith: QUEST_REF } },
        },
        select: { state: true, updatedAt: true, node: { select: { packRef: true } } },
      }),
    ),
    loadQuests(db, pack),
  ]);
  const goal = checkGoal(pack, all, opts.goal ?? account.atmonsGoal) ?? { kind: "all" as const };
  const t = await packTexts(db, pack.id, opts.lang ?? readPrefs(account.prefs).language);
  const done = new Set<string>();
  const skipped = new Set<string>();
  const finished: { id: string; chapter: string; at: number }[] = [];
  const chapterOf = new Map(all.quests.map((q) => [q.id, q.chapter]));
  const questOfId = new Map(all.quests.map((q) => [q.id, q]));
  for (const r of rows) {
    const id = questOf(r.node.packRef)!;
    if (r.state === "skipped") skipped.add(id);
    else {
      done.add(id);
      const chapter = chapterOf.get(id);
      if (chapter) finished.push({ id, chapter, at: r.updatedAt.getTime() });
    }
  }
  const pace = paceFactors(finished, (id) => questMinutes(questOfId.get(id) ?? { tasks: [] }));
  const route = buildRoute({ quests: all.quests, goal, done, skipped, pace, limit: opts.limit });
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
