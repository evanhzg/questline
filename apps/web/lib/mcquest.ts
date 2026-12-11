// What `/ql` answers in game (5.3): the next quest of the book, marking it done or setting it aside,
// where an item comes up in the book, and questions for the AI. The server mod posts these with its
// MINECRAFT_SERVER token for a linked player (lib/mclink); everything here acts on that player's
// account. The next quest is the first step of the account's route (lib/atmons-route, 5.4).
// The AI only answers questions here: the `ask` job reads, it changes nothing.
import { z } from "zod";
import { asAccount, type Db, type Prisma } from "@questline/db";
import { priorityOf, readAiSettings, routeFor } from "@questline/ai";
import {
  currentPack,
  GAME_KEY,
  questOf,
  questPrefix,
  ref,
  type PackContent,
  type QuestCriteria,
} from "@questline/minecraft";
import { loadWalkthroughTip } from "@questline/minecraft/walkthrough-store";
import { setAtmons, tally } from "./atmons";
import { readPrefs } from "@questline/planner/prefs";
import { chapterOrder, questRoute, type Pack, type Step as RouteStepInfo } from "./atmons-route";
import { line, packTexts } from "./atmons-text";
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
export type Lang = (typeof LANGS)[number];

export const commandInput = z.discriminatedUnion("command", [
  z.object({ command: z.literal("next"), player, lang: z.enum(LANGS).optional() }).strict(),
  z
    .object({
      command: z.literal("done"),
      player,
      quest: questId.optional(),
      lang: z.enum(LANGS).optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal("skip"),
      player,
      quest: questId.optional(),
      lang: z.enum(LANGS).optional(),
    })
    .strict(),
  z
    .object({
      command: z.literal("where"),
      player,
      item: z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/),
      lang: z.enum(LANGS).optional(),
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

export type Step = RouteStepInfo & {
  /** One concise walkthrough tip for the step, in the player's language (5.13). */
  tip?: string;
};
export type BookTally = { done: number; required: number };

export { chapterOrder };

async function loadPack(db: Db, gameKey: string): Promise<Pack | null> {
  const pack = await currentPack(db, gameKey);
  return pack
    ? { id: pack.id, gameKey: pack.gameKey, content: pack.content as unknown as PackContent }
    : null;
}

/** The account's done and set-aside quests in the pack. */
async function questStates(db: Db, accountId: string, packId: string, gameKey = GAME_KEY) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.progress.findMany({
      where: {
        accountId,
        state: { in: ["done", "skipped"] },
        node: { packId, packRef: { startsWith: questPrefix(gameKey) } },
      },
      select: { state: true, node: { select: { packRef: true } } },
    }),
  );
  const done = new Set<string>();
  const skipped = new Set<string>();
  for (const r of rows) (r.state === "done" ? done : skipped).add(questOf(r.node.packRef)!);
  return { done, skipped };
}

async function questsOf(db: Db, packId: string, ids: string[], gameKey = GAME_KEY) {
  const nodes = await db.node.findMany({
    where: { packId, packRef: { in: ids.map((id) => ref.quest(id, gameKey)) } },
    select: { packRef: true, title: true, criteria: true },
  });
  return new Map(
    nodes.map((n) => {
      const c = n.criteria as unknown as QuestCriteria;
      return [questOf(n.packRef)!, { ...c, title: n.title }] as [
        string,
        QuestCriteria & { title: string },
      ];
    }),
  );
}

async function accountLang(db: Db, accountId: string, given?: Lang): Promise<Lang> {
  if (given) return given;
  const account = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { prefs: true } }),
  );
  return readPrefs(account.prefs).language;
}

async function findNext(db: Db, accountId: string, pack: Pack, lang: Lang): Promise<Step | null> {
  const first = (await questRoute(db, accountId, pack, { limit: 1, lang })).steps[0];
  if (!first) return null;
  const texts = lang !== "en" ? await packTexts(db, pack.id, lang) : undefined;
  const tip = await loadWalkthroughTip(db, pack.id, first.chapter.id, first.quest, lang, { texts });
  return {
    quest: first.quest,
    title: first.title,
    chapter: first.chapter,
    tasks: first.tasks,
    ...(tip ? { tip } : {}),
  };
}

async function stepFor(db: Db, pack: Pack, id: string, lang: Lang): Promise<Step | null> {
  const chapter = pack.content.chapters.find((c) => c.quests.includes(id));
  const q = (await questsOf(db, pack.id, [id], pack.gameKey ?? GAME_KEY)).get(id);
  if (!chapter || !q) return null;
  const t = await packTexts(db, pack.id, lang);
  return {
    quest: id,
    title: line(t, `quest.${id}.title`, q.title),
    chapter: { id: chapter.id, title: line(t, `chapter.${chapter.id}.title`, chapter.title) },
    tasks: q.tasks.slice(0, 5).map((x) => line(t, `task.${x.id}.title`, x.title)),
  };
}

export type NextAnswer = { step: Step | null; book: BookTally };

export async function nextStep(
  db: Db,
  accountId: string,
  gameKey = GAME_KEY,
  lang?: Lang,
): Promise<NextAnswer | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const [{ done }, effective] = await Promise.all([
    questStates(db, accountId, pack.id, gameKey),
    accountLang(db, accountId, lang),
  ]);
  const t = tally(pack.content.chapters, done);
  return {
    step: await findNext(db, accountId, pack, effective),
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
  lang?: Lang,
): Promise<(NextAnswer & { changed: Step | null; nodeId: string | null }) | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const [before, effective] = await Promise.all([
    questStates(db, accountId, pack.id, gameKey),
    accountLang(db, accountId, lang),
  ]);
  const target = quest
    ? await stepFor(db, pack, quest, effective)
    : await findNext(db, accountId, pack, effective);
  let nodeId: string | null = null;
  if (target && !before.done.has(target.quest)) {
    if (how === "done") {
      nodeId = await setAtmons(db, accountId, { quest: target.quest, done: true }, gameKey);
    } else {
      nodeId = await setAside(db, accountId, pack.id, target.quest, gameKey);
    }
  }
  const after = await nextStep(db, accountId, gameKey, effective);
  return { changed: nodeId ? target : null, nodeId, step: after!.step, book: after!.book };
}

async function setAside(
  db: Db,
  accountId: string,
  packId: string,
  quest: string,
  gameKey = GAME_KEY,
) {
  const node = await db.node.findUnique({
    where: { packId_packRef: { packId, packRef: ref.quest(quest, gameKey) } },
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
  lang?: Lang,
): Promise<{ item: string; quests: WhereHit[] } | null> {
  const pack = await loadPack(db, gameKey);
  if (!pack) return null;
  const asTask = JSON.stringify([{ target: item }]);
  const asReward = JSON.stringify([{ item }]);
  // Nodes are shared game data: no account in the query.
  const [rows, { done }, effective] = await Promise.all([
    db.$queryRaw<{ packRef: string; title: string; task: boolean }[]>`
      SELECT "packRef", "title", ("criteria"->'tasks' @> ${asTask}::jsonb) AS "task"
      FROM "Node"
      WHERE "packId" = ${pack.id}
        AND ("criteria"->'tasks' @> ${asTask}::jsonb OR "criteria"->'rewards' @> ${asReward}::jsonb)
      LIMIT 200`,
    questStates(db, accountId, pack.id, gameKey),
    accountLang(db, accountId, lang),
  ]);
  const t = await packTexts(db, pack.id, effective);
  const chapterOf = new Map<string, { id: string; title: string }>();
  for (const c of pack.content.chapters)
    for (const q of c.quests) chapterOf.set(q, { id: c.id, title: c.title });
  const hits = rows.map((r) => {
    const id = questOf(r.packRef)!;
    const ch = chapterOf.get(id);
    return {
      quest: id,
      title: line(t, `quest.${id}.title`, r.title),
      chapter: ch ? line(t, `chapter.${ch.id}.title`, ch.title) : "",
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
