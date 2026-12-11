// The quest book as an objective graph, in the shape of the other packs: one node per quest, and an
// edge from each dependency to the quest that waits on it. "One of" rules become N_OF_M gates.
import type { Chapter, ChapterGroup, Quest, QuestBook, QuestReward, QuestTask } from "./book";

/** The game key of All the Mons; its packs are `atmons-quests@<pack version>`. */
export const GAME_KEY = "atmons";
export const GAME_NAME = "All the Mons";
export const PACK_NAME = "atmons-quests";
/** The pack's own files: what they say is what the game does. */
export const PACK_CONFIDENCE = 0.95;

export const ref = {
  quest: (id: string, gameKey = GAME_KEY) => `${gameKey}:quest:${id}`,
};
export const questPrefix = (gameKey = GAME_KEY) => `${gameKey}:quest:`;
export const QUEST_REF = ref.quest("");
const QUEST_REF_RE = /^[a-z0-9_-]+:quest:(.+)$/;
export const questOf = (packRef: string) => QUEST_REF_RE.exec(packRef)?.[1];

/** What a quest node keeps, so a page shows the quest from its node alone. */
export type QuestCriteria = {
  kind: "quest";
  chapter: string;
  titled: boolean;
  subtitle?: string;
  description: string[];
  x: number;
  y: number;
  optional: boolean;
  hidden?: Quest["hidden"];
  dependencies: string[];
  taskDependencies?: string[];
  requirement: Quest["requirement"];
  minRequired?: number;
  repeatable?: boolean;
  sequentialTasks?: boolean;
  icon?: string;
  tasks: QuestTask[];
  rewards: QuestReward[];
};

export type GraphNode = { ref: string; title: string; criteria: QuestCriteria };
export type GraphEdge = {
  from: string;
  to: string;
  kind: "REQUIRES" | "N_OF_M";
  n?: number;
  m?: number;
};
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

export function questCriteria(q: Quest): QuestCriteria {
  const { id: _id, title: _title, chapter, ...rest } = q;
  return { kind: "quest", chapter, ...rest };
}

export function buildGraph(book: QuestBook, gameKey = GAME_KEY): Graph {
  const nodes = book.quests.map((q) => ({
    ref: ref.quest(q.id, gameKey),
    title: q.title,
    criteria: questCriteria(q),
  }));
  const edges: GraphEdge[] = [];
  for (const q of book.quests) {
    const deps = q.dependencies;
    if (!deps.length) continue;
    // Done when any one is (one_*), or when the pack's minimum is; otherwise all of them.
    const n = q.requirement.startsWith("one_")
      ? 1
      : q.minRequired && q.minRequired < deps.length
        ? q.minRequired
        : undefined;
    for (const d of deps) {
      edges.push(
        n === undefined
          ? { from: ref.quest(d, gameKey), to: ref.quest(q.id, gameKey), kind: "REQUIRES" }
          : {
              from: ref.quest(d, gameKey),
              to: ref.quest(q.id, gameKey),
              kind: "N_OF_M",
              n,
              m: deps.length,
            },
      );
    }
  }
  return { nodes, edges };
}

/** A chapter as the pack's content keeps it: its quests in order, and which are optional. */
export type ChapterContent = Omit<Chapter, "file"> & { file: string; optional: string[] };

export type PackDiff = {
  /** The pack version progress was carried from. */
  from: string;
  added: number;
  removed: string[];
  changed: string[];
  kept: number;
};

export type PackContent = {
  id: string;
  packVersion: string;
  groups: ChapterGroup[];
  chapters: ChapterContent[];
  counts: { chapters: number; quests: number; tasks: number; dependencies: number };
  diff?: PackDiff;
};

export function packContent(
  book: QuestBook,
  version: string,
  diff?: PackDiff,
  packName = PACK_NAME,
): PackContent {
  const optional = new Set(book.quests.filter((q) => q.optional).map((q) => q.id));
  return {
    id: `${packName}@${version}`,
    packVersion: version,
    groups: book.groups,
    chapters: book.chapters.map((c) => ({
      ...c,
      optional: c.quests.filter((q) => optional.has(q)),
    })),
    counts: {
      chapters: book.report.chapters,
      quests: book.report.quests,
      tasks: book.report.tasks,
      dependencies: book.report.dependencies,
    },
    ...(diff ? { diff } : {}),
  };
}

/** What makes two versions of a quest the same to a player: its name, its tasks and what it needs. */
export function questSignature(
  title: string,
  c: Pick<QuestCriteria, "tasks" | "dependencies" | "optional">,
) {
  return JSON.stringify([
    title,
    c.optional,
    [...c.dependencies].sort(),
    c.tasks.map((t) => [t.type, t.target ?? null, t.count ?? null]),
  ]);
}

/** Quests added, removed and changed between two versions, by quest id. */
export function diffQuests(
  before: Map<string, string>,
  after: Map<string, string>,
  from: string,
): PackDiff {
  const both = [...after.keys()].filter((id) => before.has(id));
  return {
    from,
    added: after.size - both.length,
    removed: [...before.keys()].filter((id) => !after.has(id)).sort(),
    changed: both.filter((id) => before.get(id) !== after.get(id)).sort(),
    kept: both.length,
  };
}
