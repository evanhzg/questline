// Walkthrough notes (5.6), driven by the runner: while RUNNER_WALKTHROUGH is on, it queues one
// `walkthrough` job at a time for the next steps of the default walkthrough that have no AI note yet,
// and keeps what finished runs returned after `checkNotes` in @questline/minecraft. Nothing here uses the
// AI directly: the jobs go through the queue, the router and the governor like any other.
//
// Two connections: `db` is the runner's own (the restricted app role once it is set up), for the runs;
// `packDb` owns the tables (DATABASE_URL), because the walkthrough is shared game data the app role may
// only read.
import type { Prisma } from "@questline/db";
import { asAccount, type Db } from "@questline/db";
import { currentPack, GAME_KEY } from "@questline/minecraft";
import { nextNotes, saveNotes } from "@questline/minecraft/walkthrough-store";
import { queueRun } from "./store";

export const WALKTHROUGH_JOB = "walkthrough";
/** After a run that did not finish well, wait this long before queueing the next one. */
export const BACKOFF_MS = 30 * 60_000;

/** What a run keeps besides what the AI reads: where its notes go. */
type Input = { packId: string; chapterId: string; asked: string[]; applied?: boolean };

const asInput = (v: unknown): Input | null => {
  const i = v as Input | null;
  return i &&
    typeof i.packId === "string" &&
    typeof i.chapterId === "string" &&
    Array.isArray(i.asked)
    ? i
    : null;
};

const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

/** Keeps the notes of finished runs. Returns how many steps got notes and how many notes were turned down. */
export async function applyFinishedNotes(db: Db, packDb: Db, accountId: string) {
  const runs = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: { accountId, job: WALKTHROUGH_JOB, outcome: "OK" },
      orderBy: { finishedAt: "desc" },
      take: 50,
      select: { id: true, input: true, result: true },
    }),
  );
  let kept = 0;
  let rejected = 0;
  for (const run of runs) {
    const input = asInput(run.input);
    if (!input || input.applied) continue;
    const r = await saveNotes(packDb, input.packId, input.chapterId, input.asked, run.result);
    kept += r.kept;
    rejected += r.rejected.length;
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.update({
        where: { id: run.id },
        data: { input: { ...input, applied: true } as unknown as Prisma.InputJsonValue },
      }),
    );
  }
  return { kept, rejected };
}

/**
 * One look: keep finished notes, then queue the next batch of steps when nothing is being written now
 * and the last run did not fail lately. Returns the run id queued, if any.
 */
export async function walkthroughTick(
  db: Db,
  packDb: Db,
  accountId: string,
  enabled: boolean,
  now: Date,
  log: (msg: string) => void = () => {},
  gameKey = GAME_KEY,
): Promise<string | null> {
  const { kept, rejected } = await applyFinishedNotes(db, packDb, accountId);
  if (kept || rejected) log(`walkthrough notes: ${kept} steps kept, ${rejected} notes turned down`);
  if (!enabled) return null;

  const waiting = await asAccount(db, accountId, (tx) =>
    tx.aiRun.count({ where: { accountId, job: WALKTHROUGH_JOB, outcome: { in: [...WAITING] } } }),
  );
  if (waiting > 0) return null;
  const recent = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: {
        accountId,
        job: WALKTHROUGH_JOB,
        queuedAt: { gte: new Date(now.getTime() - BACKOFF_MS) },
      },
      select: { outcome: true },
    }),
  );
  if (recent.some((r) => r.outcome !== "OK")) return null;

  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  const next = await nextNotes(packDb, pack.id);
  if (!next) return null;
  return queueRun(
    db,
    accountId,
    WALKTHROUGH_JOB,
    {
      packId: next.packId,
      chapterId: next.chapter,
      asked: next.asked,
      game: gameKey,
      ...next.input,
    } as unknown as Prisma.InputJsonValue,
    "schedule",
  );
}
