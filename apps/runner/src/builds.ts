// The builds library (5.8), driven by the runner. While RUNNER_BUILDS is on, it queues one `builds` job
// at a time for the next walkthrough chapter not yet asked about. A finished run's drafts go through
// `checkBuilds`; the ones that pass wait as a proposal on the owner's account, for /atmons/builds. Once
// the owner has answered, the accepted builds are written to the shared library with their costs from the
// pack's recipe files. That last part runs whether RUNNER_BUILDS is on or not, so an answer is never stuck.
//
// Two connections, as for the walkthrough notes: `db` is the runner's own (the restricted app role once it
// is set up), for runs and proposals; `packDb` owns the tables (DATABASE_URL), for the shared library.
import type { Prisma } from "@questline/db";
import { asAccount, type Db } from "@questline/db";
import {
  asBuildsOps,
  BUILDS_PROPOSAL,
  buildsInput,
  checkBuilds,
  currentPack,
  GAME_KEY,
  type BuildsOps,
  type WalkthroughChapter,
} from "@questline/minecraft";
import {
  itemCount,
  itemFacts,
  itemNames,
  libraryIndex,
  publishBuilds,
} from "@questline/minecraft/builds-store";
import { queueRun } from "./store";

export const BUILDS_JOB = "builds";
/** After a run that did not finish well, wait this long before queueing the next one. */
export const BACKOFF_MS = 30 * 60_000;
/** A chapter whose runs failed this many times is left out. */
export const BUILDS_MAX_TRIES = 3;

type Input = {
  packId: string;
  chapterId: string;
  applied?: boolean;
  kept?: number;
  rejected?: number;
};

const asInput = (v: unknown): Input | null => {
  const i = v as Input | null;
  return i && typeof i.packId === "string" && typeof i.chapterId === "string" ? i : null;
};

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

/** The build keys already used for a pack: in the library, or in a proposal still waiting or accepted. */
async function takenKeys(db: Db, packDb: Db, accountId: string, packId: string) {
  const library = await libraryIndex(packDb, packId);
  const proposals = await asAccount(db, accountId, (tx) =>
    tx.proposal.findMany({
      where: { accountId, status: { in: ["PENDING", "APPLIED"] } },
      select: { ops: true },
    }),
  );
  const keys = new Set(library.map((b) => b.key));
  const waiting: { key: string; title: string; kind: BuildsOps["builds"][number]["kind"] }[] = [];
  for (const p of proposals) {
    const ops = asBuildsOps(p.ops);
    if (!ops || ops.packId !== packId) continue;
    for (const b of ops.builds) {
      if (keys.has(b.key)) continue;
      keys.add(b.key);
      waiting.push({ key: b.key, title: b.title, kind: b.kind });
    }
  }
  return { keys, library: [...library, ...waiting] };
}

/**
 * Turns finished runs into proposals: each run's drafts are checked against its chapter as it is now and
 * against the pack's items. Returns how many drafts were kept and turned down.
 */
export async function proposeFinishedBuilds(db: Db, packDb: Db, accountId: string) {
  const runs = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: { accountId, job: BUILDS_JOB, outcome: "OK" },
      orderBy: { finishedAt: "asc" },
      take: 50,
      select: { id: true, input: true, result: true },
    }),
  );
  let kept = 0;
  let rejected = 0;
  for (const run of runs) {
    const input = asInput(run.input);
    if (!input || input.applied) continue;
    const row = await packDb.packWalkthrough.findUnique({
      where: { packId_chapter: { packId: input.packId, chapter: input.chapterId } },
      select: { content: true },
    });
    let mine = { kept: 0, rejected: 0 };
    if (row) {
      const chapter = row.content as unknown as WalkthroughChapter;
      const given = (run.result ?? {}) as {
        builds?: { machines?: unknown; materials?: unknown }[];
      };
      const ids = (Array.isArray(given.builds) ? given.builds : []).flatMap((b) =>
        [b?.machines, b?.materials].flatMap((l) =>
          Array.isArray(l) ? l.map((x) => String((x as { item?: unknown })?.item ?? "")) : [],
        ),
      );
      // Without the pack's items (its mods were not read), only the quest book's items are known.
      const hasItems = (await itemCount(packDb, input.packId)) > 0;
      const facts = hasItems ? await itemFacts(packDb, input.packId, ids) : new Map();
      const book = new Set(chapter.items);
      const { keys } = await takenKeys(db, packDb, accountId, input.packId);
      const res = checkBuilds(
        { chapter, known: (id) => facts.has(id) || book.has(id), taken: keys },
        run.result,
      );
      mine = { kept: res.builds.length, rejected: res.rejected.length };
      if (res.builds.length) {
        const ops: BuildsOps = {
          kind: BUILDS_PROPOSAL,
          packId: input.packId,
          chapter: input.chapterId,
          chapterTitle: chapter.title,
          builds: res.builds,
          rejected: res.rejected,
        };
        await asAccount(db, accountId, (tx) =>
          tx.proposal.create({ data: { accountId, aiRunId: run.id, ops: json(ops) } }),
        );
      }
    }
    kept += mine.kept;
    rejected += mine.rejected;
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.update({
        where: { id: run.id },
        data: { input: json({ ...input, applied: true, ...mine }) },
      }),
    );
  }
  return { kept, rejected };
}

/** Writes the builds the owner accepted to the library, once per proposal. Returns how many were written. */
export async function publishAcceptedBuilds(db: Db, packDb: Db, accountId: string) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.proposal.findMany({
      where: { accountId, status: "APPLIED" },
      orderBy: { decidedAt: "asc" },
      select: { id: true, ops: true, decidedAt: true },
    }),
  );
  let written = 0;
  for (const p of rows) {
    const ops = asBuildsOps(p.ops);
    if (!ops || ops.published) continue;
    const accepted = new Set(ops.decision?.accepted ?? []);
    const drafts = ops.builds.filter((b) => accepted.has(b.key));
    const res = drafts.length
      ? await publishBuilds(packDb, ops.packId, drafts, p.id, p.decidedAt ?? new Date())
      : { written: [], skipped: [] };
    written += res.written.length;
    await asAccount(db, accountId, (tx) =>
      tx.proposal.update({
        where: { id: p.id },
        data: { ops: json({ ...ops, published: { ...res, at: new Date().toISOString() } }) },
      }),
    );
  }
  return written;
}

/** The next chapter of the walkthrough no `builds` run has answered yet, and what the AI is given. */
export async function nextBuildsChapter(db: Db, packDb: Db, accountId: string, packId: string) {
  const runs = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: { accountId, job: BUILDS_JOB },
      select: { input: true, outcome: true },
    }),
  );
  const done = new Set<string>();
  const failed = new Map<string, number>();
  for (const r of runs) {
    const i = asInput(r.input);
    if (!i || i.packId !== packId) continue;
    if (r.outcome === "OK") done.add(i.chapterId);
    else if (!(WAITING as readonly string[]).includes(r.outcome))
      failed.set(i.chapterId, (failed.get(i.chapterId) ?? 0) + 1);
  }
  const rows = await packDb.packWalkthrough.findMany({
    where: { packId },
    orderBy: { position: "asc" },
    select: { chapter: true, content: true },
  });
  const row = rows.find(
    (r) => !done.has(r.chapter) && (failed.get(r.chapter) ?? 0) < BUILDS_MAX_TRIES,
  );
  if (!row) return null;
  const chapter = row.content as unknown as WalkthroughChapter;
  const names = await itemNames(packDb, packId, chapter.items);
  const { library } = await takenKeys(db, packDb, accountId, packId);
  return {
    chapterId: row.chapter,
    input: buildsInput(
      chapter,
      (id) => names.get(id) ?? id.split(":")[1]!.replace(/_/g, " "),
      library,
    ),
  };
}

/**
 * One look: turn finished runs into proposals and publish what the owner accepted; then, while enabled,
 * queue the next chapter when nothing is being drafted now and the last run did not fail lately.
 * Returns the run id queued, if any.
 */
export async function buildsTick(
  db: Db,
  packDb: Db,
  accountId: string,
  enabled: boolean,
  now: Date,
  log: (msg: string) => void = () => {},
  gameKey = GAME_KEY,
): Promise<string | null> {
  const { kept, rejected } = await proposeFinishedBuilds(db, packDb, accountId);
  if (kept || rejected) log(`builds: ${kept} drafts waiting for review, ${rejected} turned down`);
  const written = await publishAcceptedBuilds(db, packDb, accountId);
  if (written) log(`builds: ${written} added to the library`);
  if (!enabled) return null;

  const waiting = await asAccount(db, accountId, (tx) =>
    tx.aiRun.count({ where: { accountId, job: BUILDS_JOB, outcome: { in: [...WAITING] } } }),
  );
  if (waiting > 0) return null;
  const recent = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: {
        accountId,
        job: BUILDS_JOB,
        queuedAt: { gte: new Date(now.getTime() - BACKOFF_MS) },
      },
      select: { outcome: true },
    }),
  );
  if (recent.some((r) => r.outcome !== "OK")) return null;

  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  const next = await nextBuildsChapter(db, packDb, accountId, pack.id);
  if (!next) return null;
  return queueRun(
    db,
    accountId,
    BUILDS_JOB,
    {
      packId: pack.id,
      chapterId: next.chapterId,
      game: gameKey,
      ...next.input,
    } as unknown as Prisma.InputJsonValue,
    "schedule",
  );
}
