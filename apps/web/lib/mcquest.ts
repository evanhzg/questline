// What `/ql` answers in game (5.3): the next quest of the book, marking it done or setting it aside,
// where an item comes up in the book, and questions for the AI. The server mod posts these with its
// MINECRAFT_SERVER token for a linked player (lib/mclink); everything here acts on that player's
// account. Until the pathfinder (5.4) the next quest is the first one open in the book's order: the
// first required quest, chapter by chapter, that is not done or set aside and whose dependencies are.
// The AI only answers questions here: the `ask` job reads, it changes nothing.
import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { priorityOf, readAiSettings, routeFor } from "@questline/ai";
import {
  currentPack,
  GAME_KEY,
  questOf,
  QUEST_REF,
  ref,
  type ChapterContent,
  type PackContent,
  type QuestCriteria,
} from "@questline/minecraft";
import { setAtmons, tally } from "./atmons";
import { UUID } from "./mclink";

const questId = z
  .string()
  .regex(/^[0-9A-Fa-f]{16}$/)
  .transform((s) => s.toUpperCase());
const player = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.string().regex(UUID));
/** The languages Questline answers in. Anything else gets English. */
export const LANGS = ["en", "fr"] as const;

export const commandInput = z.discriminatedUnion("command", [
  z.object({ command: z.literal("next"), player }).strict(),
  z.object({ command: z.literal("done"), player, quest: questId.optional() }).strict(),
  z.object({ command: z.literal("skip"), player, quest: questId.optional() }).strict(),
  z
    .object({
      command: z.literal("where"),
      player,
      item: z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/),
    })
    .strict(),
  z
    .object({
      command: z.literal("ask"),
      player,
      question: z.string().trim().min(1).max(500),
      lang: z.enum(LANGS).default("en"),
    })
    .strict(),
]);
export type CommandInput = z.infer<typeof commandInput>;

export type Step = {
  quest: string;
  title: string;
  chapter: { id: string; title: string };
  /** The quest's tasks, by name, at most five. */
  tasks: string[];
};
export type BookTally = { done: number; required: number };

type QuestLite = Pick<QuestCriteria, "dependencies" | "requirement" | "minRequired" | "hidden"> & {
  title: string;
  tasks: { title: string }[];
};

/** Chapters as the book shows them: those in no group first, then group by group. */
export function chapterOrder(content: Pick<PackContent, "groups" | "chapters">): ChapterContent[] {
  const groups = ["", ...content.groups.map((g) => g.id)];
  return groups.flatMap((g) => content.chapters.filter((c) => c.group === g));
}

/** A quest's dependencies are met: all of them, one of them, or the pack's minimum. */
export function depsMet(
  q: Pick<QuestCriteria, "dependencies" | "requirement" | "minRequired">,
  done: Set<string>,
): boolean {
  const deps = q.dependencies;
  if (!deps.length) return true;
  const have = deps.filter((d) => done.has(d)).length;
  if (q.requirement.startsWith("one_")) return have >= 1;
  if (q.minRequired && q.minRequired < deps.length) return have >= q.minRequired;
  return have === deps.length;
}

/** The chapter's first required quest that is not done or set aside and is open. */
export function nextInChapter(
  chapter: ChapterContent,
  quests: Map<string, QuestLite>,
  done: Set<string>,
  skipped: Set<string>,
): string | null {
  const optional = new Set(chapter.optional);
  for (const id of chapter.quests) {
    if (optional.has(id) || done.has(id) || skipped.has(id)) continue;
    const q = quests.get(id);
    // A quest hidden until it is done stays a surprise.
    if (!q || q.hidden === "invisible") continue;
    if (depsMet(q, done)) return id;
  }
  return null;
}

type Pack = { id: string; content: PackContent };

async function loadPack(db: Db, gameKey: string): Promise<Pack | null> {
  const pack = await currentPack(db, gameKey);
  return pack ? { id: pack.id, content: pack.content as unknown as PackContent } : null;
}

/** The account's done and set-aside quests in the pack. */
async function questStates(db: Db, accountId: string, packId: string) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.progress.findMany({
      where: {
        accountId,
        state: { in: ["done", "skipped"] },
        node: { packId, packRef: { startsWith: QUEST_REF } },
      },
      select: { state: true, node: { select: { packRef: true } } },
    }),
  );
  const done = new Set<string>();
  const skipped = new Set<string>();
  for (const r of rows) (r.state === "done" ? done : skipped).add(questOf(r.node.packRef)!);
  return { done, skipped };
}

async function questsOf(db: Db, packId: string, ids: string[]) {
  const nodes = await db.node.findMany({
    where: { packId, packRef: { in: ids.map(ref.quest) } },
    select: { packRef: true, title: true, criteria: true },
  });
  return new Map(
    nodes.map((n) => {
      const c = n.criteria as unknown as QuestCriteria;
      return [questOf(n.packRef)!, { ...c, title: n.title }] as [string, QuestLite & QuestCriteria];
    }),
  );
}

const stepOf = (id: string, q: QuestLite, chapter: ChapterContent): Step => ({
  quest: id,
  title: q.title,
  chapter: { id: chapter.id, title: chapter.title },
  tasks: q.tasks.slice(0, 5).map((t) => t.title),
});

async function findNext(db: Db, pack: Pack, done: Set<string>, skipped: Set<string>) {
  for (const chapter of chapterOrder(pack.content)) {
    const optional = new Set(chapter.optional);
    const open = chapter.quests.filter((q) => !optional.has(q) && !done.has(q) && !skipped.has(q));
    if (!open.length) continue;
    const quests = await questsOf(db, pack.id, open);
    const id = nextInChapter(chapter, quests, done, skipped);
    if (id) return stepOf(id, quests.get(id)!, chapter);
  }
  return null;
}

async function stepFor(db: Db, pack: Pack, id: string): Promise<Step | null> {
  const chapter = pack.content.chapters.find((c) => c.quests.includes(id));
  const q = (await questsOf(db, pack.id, [id])).get(id);
  return chapter && q ? stepOf(id, q, chapter) : null;
}

export type NextAnswer = { step: Step | null; book: BookTally };

export async function nextStep(
  db: Db,
  accountId: string,
  gameKey = GAME_KEY,
): Promise<NextAnswer | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const { done, skipped } = await questStates(db, accountId, pack.id);
  const t = tally(pack.content.chapters, done);
  return {
    step: await findNext(db, pack, done, skipped),
    book: { done: t.done, required: t.required },
  };
}

/**
 * `/ql done` and `/ql skip`: the quest the player saw (or, without one, the next quest) marked done
 * by hand, or set aside so the next one shows. A quest set aside is never one already done; the game
 * marks it done later as usual. Returns what changed and the next quest, or null without a pack.
 */
export async function markStep(
  db: Db,
  accountId: string,
  how: "done" | "skip",
  quest: string | undefined,
  gameKey = GAME_KEY,
): Promise<(NextAnswer & { changed: Step | null; nodeId: string | null }) | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const before = await questStates(db, accountId, pack.id);
  const target = quest
    ? await stepFor(db, pack, quest)
    : await findNext(db, pack, before.done, before.skipped);
  let nodeId: string | null = null;
  if (target && !before.done.has(target.quest)) {
    if (how === "done") {
      nodeId = await setAtmons(db, accountId, { quest: target.quest, done: true }, gameKey);
    } else {
      nodeId = await setAside(db, accountId, pack.id, target.quest);
    }
  }
  const after = await nextStep(db, accountId, gameKey);
  return { changed: nodeId ? target : null, nodeId, step: after!.step, book: after!.book };
}

async function setAside(db: Db, accountId: string, packId: string, quest: string) {
  const node = await db.node.findUnique({
    where: { packId_packRef: { packId, packRef: ref.quest(quest) } },
    select: { id: true },
  });
  if (!node) return null;
  await asAccount(db, accountId, async (tx) => {
    await tx.progress.createMany({
      data: [{ accountId, nodeId: node.id, state: "skipped", source: "mod" }],
      skipDuplicates: true,
    });
    await tx.progress.updateMany({
      where: { accountId, nodeId: node.id, state: { not: "done" } },
      data: { state: "skipped", source: "mod" },
    });
  });
  return node.id;
}

export type WhereHit = {
  quest: string;
  title: string;
  chapter: string;
  /** The item is one of the quest's tasks (to hand in or find), or one of its rewards. */
  as: "task" | "reward";
  done: boolean;
};

/** `/ql where <item>`: the quests that ask for the item or give it, open ones first. At most five. */
export async function whereItem(
  db: Db,
  accountId: string,
  item: string,
  gameKey = GAME_KEY,
): Promise<{ item: string; quests: WhereHit[] } | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const asTask = JSON.stringify([{ target: item }]);
  const asReward = JSON.stringify([{ item }]);
  // Nodes are shared game data: no account in the query.
  const rows = await db.$queryRaw<{ packRef: string; title: string; task: boolean }[]>`
    SELECT "packRef", "title", ("criteria"->'tasks' @> ${asTask}::jsonb) AS "task"
    FROM "Node"
    WHERE "packId" = ${pack.id}
      AND ("criteria"->'tasks' @> ${asTask}::jsonb OR "criteria"->'rewards' @> ${asReward}::jsonb)
    LIMIT 200`;
  const { done } = await questStates(db, accountId, pack.id);
  const chapterOf = new Map<string, string>();
  for (const c of pack.content.chapters) for (const q of c.quests) chapterOf.set(q, c.title);
  const hits = rows.map((r) => {
    const id = questOf(r.packRef)!;
    return {
      quest: id,
      title: r.title,
      chapter: chapterOf.get(id) ?? "",
      as: r.task ? ("task" as const) : ("reward" as const),
      done: done.has(id),
    };
  });
  return { item, quests: rankWhere(hits).slice(0, 5) };
}

/** Open quests before done ones, and a task before a reward. Stable otherwise. */
export const rankWhere = (hits: WhereHit[]) =>
  hits
    .map((h, i) => ({ h, i }))
    .sort(
      (a, b) =>
        Number(a.h.done) - Number(b.h.done) ||
        Number(a.h.as === "reward") - Number(b.h.as === "reward") ||
        a.i - b.i,
    )
    .map((x) => x.h);

/** At most this many questions waiting for an answer per account. */
export const MAX_OPEN_ASKS = 3;
const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

/**
 * `/ql ask <question>`: queues the `ask` job on the account's runner, at its route's priority. Null
 * when too many questions already wait. The answer is read with `askAnswer`.
 */
export async function queueAsk(
  db: Db,
  accountId: string,
  question: string,
  lang: (typeof LANGS)[number],
  step: Step | null,
): Promise<string | null> {
  return asAccount(db, accountId, async (tx) => {
    const open = await tx.aiRun.count({
      where: { accountId, job: "ask", outcome: { in: [...WAITING] } },
    });
    if (open >= MAX_OPEN_ASKS) return null;
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true },
    });
    const route = routeFor(readAiSettings(a.ai), "ask");
    if (!route) throw new Error('no route for job "ask"');
    const planned = route.normal;
    const input: Prisma.InputJsonValue = {
      question,
      lang,
      game: GAME_KEY,
      from: "questline-link",
      ...(step
        ? { step: { quest: step.quest, title: step.title, chapter: step.chapter.title } }
        : {}),
    };
    const run = await tx.aiRun.create({
      data: {
        accountId,
        job: "ask",
        trigger: "user",
        priority: priorityOf(route.class),
        input,
        provider:
          planned.provider === "claude" || planned.provider === "gemini"
            ? planned.provider
            : "none",
        model: planned.provider === "claude" ? planned.model : "none",
        effort: "effort" in planned ? planned.effort : "none",
        outcome: "QUEUED",
      },
      select: { id: true },
    });
    return run.id;
  });
}

export type AskAnswer =
  { state: "waiting" } | { state: "done"; answer: string } | { state: "failed" };

/** The answer to a question asked from the game, or null when the run is not the account's. */
export async function askAnswer(
  db: Db,
  accountId: string,
  runId: string,
): Promise<AskAnswer | null> {
  const run = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findFirst({
      where: { id: runId, accountId, job: "ask" },
      select: { outcome: true, result: true },
    }),
  );
  if (!run) return null;
  if ((WAITING as readonly string[]).includes(run.outcome)) return { state: "waiting" };
  const answer = (run.result as { answer?: unknown } | null)?.answer;
  if (run.outcome === "OK" && typeof answer === "string" && answer.trim())
    return { state: "done", answer: answer.trim().slice(0, 1000) };
  return { state: "failed" };
}
