// What the tailored walkthrough (5.10) is built from, read the same way by the website and the runner:
// the pack's quests and walkthrough (shared game data), and the account's own progress, goal, linked
// player's situation (5.9) and the AI's changes in force (applied tailor proposals). Each account read
// goes through `asAccount`, so row-level security keeps it to that account.
import { asAccount, type Db } from "@questline/db";
import { plain } from "./book";
import {
  GAME_KEY,
  questOf,
  questPrefix,
  type ChapterContent,
  type PackContent,
  type QuestCriteria,
} from "./graph";
import {
  buildRoute,
  paceFactors,
  parseGoal,
  questMinutes,
  type Goal,
  type Pace,
  type RouteQuest,
  type RouteStep,
} from "./route";
import {
  activeChanges,
  filterTags,
  tailorWalkthrough,
  TAILOR_PROPOSAL,
  type ActiveChange,
  type TailoredWalkthrough,
  type TailorPlayer,
} from "./tailor";
import type { Walkthrough } from "./walkthrough";
import { loadWalkthrough } from "./walkthrough-store";

export type RoutePack = { id: string; gameKey?: string; content: PackContent };

export type RouteQuests = {
  /** Every quest, in the book's order (chapter by chapter, as the book shows them). */
  quests: RouteQuest[];
  byId: Map<
    string,
    { title: string; tasks: { id: string; title: string }[]; chapter: ChapterContent }
  >;
};

/** Chapters as the book shows them: those in no group first, then group by group. */
export function bookChapters(content: Pick<PackContent, "groups" | "chapters">): ChapterContent[] {
  const groups = ["", ...content.groups.map((g) => g.id)];
  return groups.flatMap((g) => content.chapters.filter((c) => c.group === g));
}

/** The pack's quests as the pathfinder reads them. A pack never changes once loaded, so callers may cache this. */
export async function readRouteQuests(db: Pick<Db, "node">, pack: RoutePack): Promise<RouteQuests> {
  const nodes = await db.node.findMany({
    where: { packId: pack.id, packRef: { startsWith: questPrefix(pack.gameKey ?? GAME_KEY) } },
    select: { packRef: true, title: true, criteria: true },
  });
  const nodeOf = new Map(nodes.map((n) => [questOf(n.packRef)!, n]));
  const quests: RouteQuest[] = [];
  const byId: RouteQuests["byId"] = new Map();
  for (const chapter of bookChapters(pack.content)) {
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
export function checkGoal(
  pack: Pick<RoutePack, "content">,
  quests: Pick<RouteQuests, "byId"> | null,
  text: string,
): Goal | null {
  const goal = parseGoal(text);
  if (!goal) return null;
  if (goal.kind === "chapter")
    return pack.content.chapters.some((c) => c.id === goal.chapter) ? goal : null;
  if (goal.kind === "quest") return quests?.byId.has(goal.quest) ? goal : null;
  return goal;
}

const textLine = (texts: ReadonlyMap<string, string> | undefined, key: string, en: string) => {
  const s = texts?.get(key);
  return s ? plain(s).trim() || en : en;
};

/** The goal in words: the whole book, a chapter or a quest. */
export function goalWords(
  goal: Goal,
  pack: Pick<RoutePack, "content">,
  quests: Pick<RouteQuests, "byId">,
  lang = "en",
  texts?: ReadonlyMap<string, string>,
): string {
  const fr = lang === "fr";
  if (goal.kind === "all") return fr ? "tout le livre de quêtes" : "the whole quest book";
  if (goal.kind === "chapter") {
    const en = pack.content.chapters.find((c) => c.id === goal.chapter)?.title ?? goal.chapter;
    const title = textLine(texts, `chapter.${goal.chapter}.title`, en);
    return fr ? `le chapitre ${title}` : `the chapter ${title}`;
  }
  const en = quests.byId.get(goal.quest)?.title ?? goal.quest;
  const title = textLine(texts, `quest.${goal.quest}.title`, en);
  return fr ? `la quête ${title}` : `the quest ${title}`;
}

export type AccountProgress = {
  done: Set<string>;
  /** Quests the player set aside. */
  skipped: Set<string>;
  /** Done quests with when, for the pace. */
  finished: { id: string; chapter: string; at: number }[];
  /** The goal kept on the account (unchecked), and the account's settings. */
  goal: string;
  prefs: unknown;
};

/** Reads the account's goal for a Minecraft pack from `mcGoals`, falling back to `atmonsGoal` for ATMons. */
export function readMcGoal(
  account: { atmonsGoal: string; mcGoals?: unknown },
  gameKey = GAME_KEY,
): string {
  const map =
    account.mcGoals && typeof account.mcGoals === "object" && !Array.isArray(account.mcGoals)
      ? (account.mcGoals as Record<string, unknown>)
      : {};
  const specific = map[gameKey];
  if (typeof specific === "string" && specific.trim()) return specific;
  return gameKey === GAME_KEY ? account.atmonsGoal : "all";
}

/** The account's quest progress in a pack, and its goal. */
export async function accountProgress(
  db: Db,
  accountId: string,
  packId: string,
  quests: Pick<RouteQuests, "quests">,
  gameKey = GAME_KEY,
): Promise<AccountProgress> {
  const [account, rows] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { atmonsGoal: true, mcGoals: true, prefs: true },
      }),
      tx.progress.findMany({
        where: {
          accountId,
          state: { in: ["done", "skipped"] },
          node: { packId, packRef: { startsWith: questPrefix(gameKey) } },
        },
        select: { state: true, updatedAt: true, node: { select: { packRef: true } } },
      }),
    ]),
  );
  const chapterOf = new Map(quests.quests.map((q) => [q.id, q.chapter]));
  const done = new Set<string>();
  const skipped = new Set<string>();
  const finished: AccountProgress["finished"] = [];
  for (const r of rows) {
    const id = questOf(r.node.packRef)!;
    if (r.state === "skipped") skipped.add(id);
    else {
      done.add(id);
      const chapter = chapterOf.get(id);
      if (chapter) finished.push({ id, chapter, at: r.updatedAt.getTime() });
    }
  }
  return {
    done,
    skipped,
    finished,
    goal: readMcGoal(account, gameKey),
    prefs: account.prefs,
  };
}

/** The player's pace, from their finished quests. */
export function paceOf(
  quests: Pick<RouteQuests, "quests">,
  finished: AccountProgress["finished"],
): Pace {
  const byId = new Map(quests.quests.map((q) => [q.id, q]));
  return paceFactors(finished, (id) => questMinutes(byId.get(id) ?? { tasks: [] }));
}

export type Situation = {
  uuid: string;
  name: string;
  inventory: Record<string, number> | null;
  dimension: string | null;
  pokedex: { seen: number; caught: number } | null;
  recipes: number | null;
  updatedAt: Date;
};

export type TailorState = {
  pack: RoutePack;
  walkthrough: Walkthrough;
  quests: RouteQuests;
  goal: Goal;
  done: Set<string>;
  skipped: Set<string>;
  pace: Pace;
  route: RouteStep[];
  /** The linked player who reported last, when there is one. */
  situation: Situation | null;
  tags: Map<string, string[]>;
  /** The AI's changes in force, and every key its added steps used. */
  active: ActiveChange[];
  keys: Set<string>;
  /** Raw account preferences (for reading the player's language without an extra query). */
  prefs: unknown;
  tailored: TailoredWalkthrough;
};

/**
 * Everything the tailored walkthrough needs, and the walkthrough itself. Null when the pack has no
 * walkthrough yet. `shared` reads the pack's shared data (the runner's owner connection); `quests` may
 * come from a cache.
 */
export async function loadTailorState(
  db: Db,
  accountId: string,
  pack: RoutePack,
  opts: {
    shared?: Db;
    quests?: RouteQuests;
    lang?: string;
    texts?: ReadonlyMap<string, string>;
  } = {},
): Promise<TailorState | null> {
  const shared = opts.shared ?? db;
  const walkthrough = await loadWalkthrough(shared, pack.id, opts.lang ?? "en", {
    texts: opts.texts,
  });
  if (!walkthrough) return null;
  const quests = opts.quests ?? (await readRouteQuests(shared, pack));
  const tagNames = new Set<string>();
  for (const c of walkthrough.chapters)
    for (const s of c.steps)
      for (const b of s.bring) for (const t of filterTags(b.item)) tagNames.add(t);

  const [progress, row, proposals, tagRows] = await Promise.all([
    accountProgress(db, accountId, pack.id, quests, pack.gameKey ?? GAME_KEY),
    asAccount(db, accountId, (tx) =>
      tx.minecraftSituation.findFirst({ where: { accountId }, orderBy: { updatedAt: "desc" } }),
    ),
    asAccount(db, accountId, (tx) =>
      tx.proposal.findMany({
        where: { accountId, status: "APPLIED", ops: { path: ["kind"], equals: TAILOR_PROPOSAL } },
        orderBy: { createdAt: "asc" },
        select: { id: true, ops: true },
      }),
    ),
    tagNames.size
      ? shared.packTag.findMany({
          where: { packId: pack.id, tag: { in: [...tagNames] } },
          select: { tag: true, items: true },
        })
      : Promise.resolve([]),
  ]);

  const goal = checkGoal(pack, quests, progress.goal) ?? { kind: "all" as const };
  const pace = paceOf(quests, progress.finished);
  const route = buildRoute({
    quests: quests.quests,
    goal,
    done: progress.done,
    skipped: progress.skipped,
    pace,
  }).steps;
  const tags = new Map(tagRows.map((t) => [t.tag, (t.items ?? []) as string[]]));
  const { active, keys } = activeChanges(proposals, pack.id);
  const dex = (row?.pokedex ?? null) as Record<string, string> | null;
  const situation: Situation | null = row
    ? {
        uuid: row.playerUuid,
        name: row.playerName,
        inventory: (row.inventory ?? null) as Record<string, number> | null,
        dimension: row.dimension,
        pokedex: dex
          ? {
              seen: Object.keys(dex).length,
              caught: Object.values(dex).filter((s) => s === "caught").length,
            }
          : null,
        recipes: Array.isArray(row.recipes) ? row.recipes.length : null,
        updatedAt: row.updatedAt,
      }
    : null;
  const tailored = tailorWalkthrough({
    walkthrough,
    quests: quests.quests,
    route,
    done: progress.done,
    inventory: situation?.inventory ?? null,
    tags,
    changes: active,
  });
  return {
    pack,
    walkthrough,
    quests,
    goal,
    done: progress.done,
    skipped: progress.skipped,
    pace,
    route,
    situation,
    tags,
    active,
    keys,
    prefs: progress.prefs,
    tailored,
  };
}

/** Advancements earned per mod, most first: the tech milestones. */
export async function milestones(db: Db, accountId: string, player: string) {
  const events = await asAccount(db, accountId, (tx) =>
    tx.event.findMany({ where: { accountId, type: "mc.advancement" }, select: { payload: true } }),
  );
  const by = new Map<string, number>();
  for (const e of events) {
    const p = e.payload as { id?: string; player?: string };
    if (!p.id || p.player !== player) continue;
    const mod = p.id.split(":")[0]!;
    by.set(mod, (by.get(mod) ?? 0) + 1);
  }
  return [...by]
    .map(([mod, count]) => ({ mod, count }))
    .sort((a, b) => b.count - a.count || a.mod.localeCompare(b.mod))
    .slice(0, 12);
}

/** Who the AI tailors for, as it reads it. */
export async function tailorPlayer(
  db: Db,
  accountId: string,
  s: Situation | null,
): Promise<TailorPlayer | null> {
  if (!s) return null;
  return {
    name: s.name,
    dimension: s.dimension,
    pokedex: s.pokedex,
    recipes: s.recipes,
    milestones: await milestones(db, accountId, s.uuid),
  };
}
