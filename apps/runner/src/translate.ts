// Quest-book translation (5.5), driven by the runner: while a language is turned on (RUNNER_TRANSLATE=fr),
// it queues `translate` jobs for the next English entries that have no text in that language, and keeps
// what finished runs returned, after the rules in @questline/minecraft check it.
// Nothing here uses the AI directly: the jobs go through the queue, the router and the governor like any
// other, at research priority, and wait in lean mode.
//
// By default one run at a time, Gemini first like any job. With RUNNER_TRANSLATE_LANES (5.6.2), up to
// two lanes per provider run side by side, each pinned to its provider: a batch per lane, and no entry
// in two batches at once.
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
import { syncPackWalkthroughTexts } from "@questline/minecraft/walkthrough-store";
import { queueRun } from "./store";
import { MAX_LANE_RUNS, type RunLane } from "./worker";

export const TRANSLATE_JOB = "translate";
/** About this much English per run, and at most this many entries. */
export const BATCH_CHARS = 5000;
export const BATCH_ITEMS = 30;
/** After a run that did not finish well, wait this long before queueing the next one (per provider with lanes). */
export const BACKOFF_MS = 30 * 60_000;
/** Lanes per provider, and in all. */
export const MAX_LANES_PER_PROVIDER = 2;
export const MAX_LANES = MAX_LANE_RUNS;

type Input = {
  lang: string;
  packId: string;
  game: string;
  entries: TextEntry[];
  lane?: RunLane;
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

/**
 * RUNNER_TRANSLATE_LANES, such as `gemini:2,claude:2`: how many lanes on each provider, one when the
 * count is left out. Empty or unset gives no lanes: one run at a time, as before. Throws on anything else.
 */
export function parseLanes(raw: string | undefined): RunLane[] {
  const lanes: RunLane[] = [];
  const seen = new Set<string>();
  for (const part of (raw ?? "").split(",").map((s) => s.trim().toLowerCase())) {
    if (!part) continue;
    const m = /^(gemini|claude)(?::(\d+))?$/.exec(part);
    if (!m) {
      throw new Error(
        `RUNNER_TRANSLATE_LANES: "${part}" is not a lane; write gemini:2,claude:2 (provider:count)`,
      );
    }
    const provider = m[1] as RunLane["provider"];
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (seen.has(provider)) throw new Error(`RUNNER_TRANSLATE_LANES names ${provider} twice`);
    seen.add(provider);
    if (count < 1 || count > MAX_LANES_PER_PROVIDER) {
      throw new Error(
        `RUNNER_TRANSLATE_LANES: ${provider} takes 1 to ${MAX_LANES_PER_PROVIDER} lanes, not ${count}`,
      );
    }
    for (let i = 1; i <= count; i++) lanes.push({ name: `${provider}-${i}`, provider });
  }
  if (lanes.length > MAX_LANES)
    throw new Error(`RUNNER_TRANSLATE_LANES: ${MAX_LANES} lanes at most`);
  return lanes;
}

const takenKey = (lang: string, key: string) => `${lang}\n${key}`;

/**
 * The next batch from the untranslated entries, leaving out those another batch holds (`taken`, by
 * `takenKey`), and marks its own entries taken. Null when nothing is left.
 */
export function nextBatch(
  untranslated: TextEntry[],
  lang: string,
  taken: Set<string>,
): TextEntry[] | null {
  const free = untranslated.filter((e) => !taken.has(takenKey(lang, e.key)));
  const [batch] = batchEntries(free, BATCH_CHARS, BATCH_ITEMS);
  if (!batch) return null;
  for (const e of batch) taken.add(takenKey(lang, e.key));
  return batch;
}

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

export interface TranslateOptions {
  /** RUNNER_TRANSLATE_LANES, parsed. Empty: one run at a time, on whichever provider the router picks. */
  lanes?: RunLane[];
  /**
   * Whether a provider can take work now (on in settings, set up, not set aside). A lane of a provider
   * that cannot gets no new batch; the others go on.
   */
  providerOpen?: (provider: RunLane["provider"]) => boolean | Promise<boolean>;
  /** The game whose pack is translated (tests use their own). */
  gameKey?: string;
}

/**
 * One look: keep finished work, then queue the next batch for each lane that has none going on and
 * whose provider did not fail lately. Without lanes, one batch when nothing translates now and the last
 * run did not fail lately. A batch never holds an entry another batch is still working on. Returns the
 * run ids queued.
 */
/**
 * The packs whose walkthrough notes were synced into PackText since the runner started. Importing the
 * walkthrough and saving notes keep them in step afterwards, so one sync a pack per start is enough
 * (notes written before 5.13.0); it reads every chapter, too much for every look.
 */
const walkthroughTextsSynced = new Set<string>();

export async function translateTick(
  db: Db,
  packDb: Db,
  accountId: string,
  langs: string[],
  now: Date,
  log: (msg: string) => void = () => {},
  opts: TranslateOptions = {},
): Promise<string[]> {
  const { kept, failed } = await applyFinished(db, packDb, accountId);
  if (kept || failed) log(`translation: kept ${kept}, turned down ${failed}`);
  if (!langs.length) return [];
  const laned = !!opts.lanes?.length;
  const gameKey = opts.gameKey ?? GAME_KEY;

  const recent = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: {
        accountId,
        job: TRANSLATE_JOB,
        queuedAt: { gte: new Date(now.getTime() - BACKOFF_MS) },
        outcome: { notIn: ["OK", ...WAITING] },
      },
      select: { provider: true, input: true },
    }),
  );
  // Runs queued or going on hold their entries until they end. Finished ones were kept just above.
  const busy = (
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.findMany({
        where: { accountId, job: TRANSLATE_JOB, outcome: { in: [...WAITING] } },
        select: { input: true },
      }),
    )
  ).map((r) => asInput(r.input));
  const taken = new Set(
    busy.flatMap((i) => (i ? i.entries.map((e) => takenKey(i.lang, e.key)) : [])),
  );

  const lanes: (RunLane | null)[] = laned ? opts.lanes! : [null];
  const queued: string[] = [];
  let pack: Awaited<ReturnType<typeof currentPack>> | undefined;
  for (const lane of lanes) {
    if (lane) {
      if (busy.some((i) => i?.lane?.name === lane.name)) continue;
      // A failure sets its provider's lanes back by BACKOFF_MS; the other provider's lanes go on.
      const failedLately = recent.some(
        (r) => (asInput(r.input)?.lane?.provider ?? r.provider) === lane.provider,
      );
      if (failedLately) continue;
      if (opts.providerOpen && !(await opts.providerOpen(lane.provider))) continue;
    } else {
      if (busy.length || recent.length) return [];
    }

    pack ??= await currentPack(db, gameKey);
    if (!pack) return queued;
    if (!walkthroughTextsSynced.has(pack.id)) {
      await syncPackWalkthroughTexts(packDb, pack.id);
      walkthroughTextsSynced.add(pack.id);
    }
    for (const lang of langs) {
      const next = await untranslated(db, pack.id, lang, BATCH_ITEMS * 4 + taken.size);
      const batch = nextBatch(next, lang, taken);
      if (!batch) continue;
      const input: Input = {
        lang,
        packId: pack.id,
        game: gameKey,
        entries: batch,
        ...(lane && { lane }),
      };
      const id = await queueRun(
        db,
        accountId,
        TRANSLATE_JOB,
        input as unknown as Prisma.InputJsonValue,
        "schedule",
      );
      queued.push(id);
      if (lane) log(`translation [${lane.name}]: queued ${batch.length} ${lang} texts (${id})`);
      break;
    }
  }
  return queued;
}
