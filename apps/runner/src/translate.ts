// Quest-book translation (5.5), driven by the runner: while a language is turned on (RUNNER_TRANSLATE=fr),
// it queues one `translate` job at a time for the next English entries that have no text in that
// language, and keeps what finished runs returned, after the rules in @questline/minecraft check it.
// Nothing here uses the AI directly: the jobs go through the queue, the router and the governor like any
// other, at research priority, and wait in lean mode.
import type { Prisma } from "@questline/db";
import { asAccount, type Db } from "@questline/db";
import {
  batchEntries,
  currentPack,
  GAME_KEY,
  saveTranslations,
  untranslated,
  type TextEntry,
} from "@questline/minecraft";
import { queueRun } from "./store";

export const TRANSLATE_JOB = "translate";
/** About this much English per run, and at most this many entries. */
export const BATCH_CHARS = 5000;
export const BATCH_ITEMS = 30;
/** After a run that did not finish well, wait this long before queueing the next one. */
export const BACKOFF_MS = 30 * 60_000;

type Input = {
  lang: string;
  packId: string;
  game: string;
  entries: TextEntry[];
  applied?: boolean;
};

const asInput = (v: unknown): Input | null => {
  const i = v as Input | null;
  return i && typeof i.lang === "string" && typeof i.packId === "string" && Array.isArray(i.entries)
    ? i
    : null;
};

const asGiven = (v: unknown): TextEntry[] => {
  const list = (v as { translations?: unknown } | null)?.translations;
  return Array.isArray(list)
    ? list.filter(
        (x): x is TextEntry => !!x && typeof x.key === "string" && typeof x.text === "string",
      )
    : [];
};

const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

/** Keeps the work of finished runs. Returns how many entries were kept and how many were turned down. */
/** `packDb` owns PackText (the app role only reads it), so the translations are saved with it. */
export async function applyFinished(db: Db, packDb: Db, accountId: string) {
  const runs = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: { accountId, job: TRANSLATE_JOB, outcome: "OK" },
      orderBy: { finishedAt: "desc" },
      take: 50,
      select: { id: true, input: true, result: true },
    }),
  );
  let kept = 0;
  let failed = 0;
  for (const run of runs) {
    const input = asInput(run.input);
    if (!input || input.applied) continue;
    const r = await saveTranslations(
      packDb,
      input.packId,
      input.lang,
      input.entries,
      asGiven(run.result),
    );
    kept += r.kept;
    failed += r.failed;
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.update({
        where: { id: run.id },
        data: { input: { ...input, applied: true } as unknown as Prisma.InputJsonValue },
      }),
    );
  }
  return { kept, failed };
}

/**
 * One look: keep finished work, then queue the next batch for one language when nothing translates now
 * and the last run did not fail lately. Returns the run id queued, if any.
 */
export async function translateTick(
  db: Db,
  packDb: Db,
  accountId: string,
  langs: string[],
  now: Date,
  log: (msg: string) => void = () => {},
): Promise<string | null> {
  const { kept, failed } = await applyFinished(db, packDb, accountId);
  if (kept || failed) log(`translation: kept ${kept}, turned down ${failed}`);
  if (!langs.length) return null;

  const recent = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: {
        accountId,
        job: TRANSLATE_JOB,
        queuedAt: { gte: new Date(now.getTime() - BACKOFF_MS) },
      },
      select: { outcome: true },
    }),
  );
  const waiting = await asAccount(db, accountId, (tx) =>
    tx.aiRun.count({ where: { accountId, job: TRANSLATE_JOB, outcome: { in: [...WAITING] } } }),
  );
  if (waiting > 0) return null;
  if (recent.some((r) => r.outcome !== "OK")) return null;

  const pack = await currentPack(db, GAME_KEY);
  if (!pack) return null;
  for (const lang of langs) {
    const next = await untranslated(db, pack.id, lang, BATCH_ITEMS * 4);
    const [batch] = batchEntries(next, BATCH_CHARS, BATCH_ITEMS);
    if (!batch) continue;
    return queueRun(
      db,
      accountId,
      TRANSLATE_JOB,
      { lang, packId: pack.id, game: GAME_KEY, entries: batch } as unknown as Prisma.InputJsonValue,
      "schedule",
    );
  }
  return null;
}
