// The tailored walkthrough (5.10), driven by the runner. While RUNNER_TAILOR is on, it queues a `tailor`
// job when the owner's game moved since the last one (5 quests done, a new chapter or dimension, or what
// they hold of what the next steps ask for), at most once every 2 hours (owner's choice). A finished
// run's changes are checked against the walkthrough as it is then (`checkTailor`), and the ones that pass
// are applied at once, as one applied proposal at the pack's autonomy level (7.1; L2 by default, the owner's
// choice in 5.10): each can be undone on the walkthrough page. That part runs whether RUNNER_TAILOR is on or
// not, so a finished run is never lost. Tailoring needs the pack's area at L2 or up: below it, no run is
// queued and a run that finishes after the level went down is not applied (it has no review screen).
//
// Two connections, as for the builds: `db` is the runner's own (the restricted app role once it is set
// up), for the account's runs, progress and proposals; `packDb` reads the shared pack data.
import type { Prisma } from "@questline/db";
import { asAccount, type Db } from "@questline/db";
import {
  checkTailor,
  currentPack,
  GAME_KEY,
  loadTexts,
  TAILOR_DUE,
  TAILOR_PROPOSAL,
  tailorBasis,
  tailorDue,
  tailoredSteps,
  tailorInput,
  tailorWalkthrough,
  type PackContent,
  type TailorBasis,
  type TailorOps,
} from "@questline/minecraft";
import { levelOf, readAutonomy } from "@questline/planner/autonomy";
import { readPrefs } from "@questline/planner/prefs";
import { itemCount, itemFacts, itemNames } from "@questline/minecraft/builds-store";
import {
  goalWords,
  loadTailorState,
  tailorPlayer,
  type RoutePack,
} from "@questline/minecraft/tailor-store";
import { queueRun } from "./store";

export const TAILOR_JOB = "tailor";

type Input = {
  packId: string;
  /** The step ids the AI was shown: the only ones it may change. */
  window: string[];
  basis: TailorBasis;
  /** The linked player whose situation it was written for (the AI reads its own `player`). */
  linked?: { uuid: string; name: string };
  applied?: boolean;
  kept?: number;
  rejected?: number;
};

const asInput = (v: unknown): Input | null => {
  const i = v as Input | null;
  return i && typeof i.packId === "string" && Array.isArray(i.window) && i.basis ? i : null;
};

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

async function packOf(packDb: Db, packId: string): Promise<RoutePack | null> {
  const p = await packDb.knowledgePack.findUnique({
    where: { id: packId },
    select: { id: true, gameKey: true, content: true },
  });
  return p ? { id: p.id, gameKey: p.gameKey, content: p.content as unknown as PackContent } : null;
}

/** The item ids a run's added steps ask to bring. */
const askedItems = (result: unknown): string[] => {
  const changes = (result as { changes?: unknown } | null)?.changes;
  return (Array.isArray(changes) ? changes : []).flatMap((c) => {
    const bring = (c as { bring?: unknown } | null)?.bring;
    return Array.isArray(bring)
      ? bring.map((b) => String((b as { item?: unknown } | null)?.item ?? ""))
      : [];
  });
};

/** The level of a game's area (7.1). Tailoring applies from L2. */
export async function gameLevel(db: Db, accountId: string, gameKey: string) {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { autonomy: true } }),
  );
  return levelOf(readAutonomy(a.autonomy), `game:${gameKey}`).level;
}

/**
 * Applies what finished runs returned, after `checkTailor` against the walkthrough as it is now: what
 * passes becomes one applied proposal per run, at the pack's level when it is L2 or up. Returns how many
 * changes were kept and turned down.
 */
export async function applyFinishedTailor(db: Db, packDb: Db, accountId: string, now: Date) {
  const [runs, account] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.aiRun.findMany({
        where: { accountId, job: TAILOR_JOB, outcome: "OK" },
        orderBy: { finishedAt: "asc" },
        take: 20,
        select: { id: true, input: true, result: true },
      }),
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { autonomy: true } }),
    ]),
  );
  const autonomy = readAutonomy(account.autonomy);
  let kept = 0;
  let rejected = 0;
  for (const run of runs) {
    const input = asInput(run.input);
    if (!input || input.applied) continue;
    const pack = await packOf(packDb, input.packId);
    const level = pack ? levelOf(autonomy, `game:${pack.gameKey}`).level : 0;
    const state =
      pack && level >= 2 ? await loadTailorState(db, accountId, pack, { shared: packDb }) : null;
    let mine = { kept: 0, rejected: 0 };
    if (state) {
      // Without the pack's items (its mods were not read), only the quest book's items are known.
      const ids = askedItems(run.result);
      const facts =
        (await itemCount(packDb, input.packId)) > 0
          ? await itemFacts(packDb, input.packId, ids)
          : new Map();
      const book = new Set(state.walkthrough.chapters.flatMap((c) => c.items));
      const res = checkTailor(
        {
          tailored: state.tailored,
          window: input.window,
          quests: new Map(state.quests.quests.map((q) => [q.id, q])),
          done: state.done,
          known: (id) => facts.has(id) || book.has(id),
          takenKeys: state.keys,
          activeAdds: state.active.filter((a) => a.change.op === "add").length,
        },
        run.result,
      );
      mine = { kept: res.changes.length, rejected: res.rejected.length };
      if (res.changes.length) {
        const ops: TailorOps = {
          kind: TAILOR_PROPOSAL,
          packId: input.packId,
          ...(input.linked ? { player: input.linked } : {}),
          changes: res.changes,
          rejected: res.rejected,
        };
        await asAccount(db, accountId, (tx) =>
          tx.proposal.create({
            data: {
              accountId,
              aiRunId: run.id,
              ops: json(ops),
              status: "APPLIED",
              autonomy: level,
              area: `game:${pack!.gameKey}`,
              decidedAt: now,
            },
          }),
        );
      }
    }
    kept += mine.kept;
    rejected += mine.rejected;
    await asAccount(db, accountId, (tx) =>
      tx.aiRun.update({
        where: { id: run.id },
        data: {
          input: json({
            ...input,
            applied: true,
            ...mine,
            ...(pack && level < 2 ? { held: `the area is at L${level}` } : {}),
          }),
        },
      }),
    );
  }
  return { kept, rejected };
}

/**
 * One look: apply finished runs; then, while enabled, queue a run when none is waiting, none was queued in
 * the last 2 hours, and the game moved since the last good one. Returns the run id queued, if any.
 */
export async function tailorTick(
  db: Db,
  packDb: Db,
  accountId: string,
  enabled: boolean,
  now: Date,
  log: (msg: string) => void = () => {},
  gameKey = GAME_KEY,
): Promise<string | null> {
  const { kept, rejected } = await applyFinishedTailor(db, packDb, accountId, now);
  if (kept || rejected)
    log(`tailored walkthrough: ${kept} changes applied, ${rejected} turned down`);
  if (!enabled) return null;
  if ((await gameLevel(db, accountId, gameKey)) < 2) return null;

  const [waiting, recent, last, account] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.aiRun.count({ where: { accountId, job: TAILOR_JOB, outcome: { in: [...WAITING] } } }),
      // At most one run every 2 hours, whatever its outcome: a failed one waits as long.
      tx.aiRun.count({
        where: {
          accountId,
          job: TAILOR_JOB,
          queuedAt: { gte: new Date(now.getTime() - TAILOR_DUE.gapMs) },
        },
      }),
      tx.aiRun.findMany({
        where: { accountId, job: TAILOR_JOB, outcome: "OK" },
        orderBy: { queuedAt: "desc" },
        take: 20,
        select: { input: true },
      }),
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { prefs: true } }),
    ]),
  );
  if (waiting > 0 || recent > 0) return null;

  const current = await currentPack(db, gameKey);
  if (!current) return null;
  const pack: RoutePack = {
    id: current.id,
    gameKey,
    content: current.content as unknown as PackContent,
  };
  const lang = readPrefs(account.prefs).language;
  const texts = lang !== "en" ? await loadTexts(packDb, pack.id, lang) : undefined;
  const state = await loadTailorState(db, accountId, pack, { shared: packDb, lang, texts });
  // Nothing to tailor yet: no walkthrough, nothing left, or nothing known of the player.
  if (!state || !tailoredSteps(state.tailored).length) return null;
  if (!state.situation && state.done.size === 0) return null;

  // Compared on the rules' order alone, so the AI's own changes never count as the game moving.
  const rulesOnly = tailorWalkthrough({
    walkthrough: state.walkthrough,
    quests: state.quests.quests,
    route: state.route,
    done: state.done,
    inventory: state.situation?.inventory ?? null,
    tags: state.tags,
  });
  const basis = tailorBasis(rulesOnly, state.done.size, state.situation?.dimension ?? null);
  const prevInput = last.map((r) => asInput(r.input)).find((i) => i?.packId === pack.id);
  const why = tailorDue(prevInput ? prevInput.basis : null, basis);
  if (!why) return null;

  const inv = state.situation?.inventory ?? null;
  const ids = new Set(Object.keys(inv ?? {}));
  for (const s of tailoredSteps(state.tailored).slice(0, 15))
    for (const b of s.bring) ids.add(b.item);
  const names = await itemNames(packDb, pack.id, ids);
  const { window, input } = tailorInput(state.tailored, {
    goal: goalWords(state.goal, pack, state.quests, lang, texts),
    player: await tailorPlayer(db, accountId, state.situation),
    inventory: inv,
    names: (id) => names.get(id) ?? id.split(":")[1]?.replace(/_/g, " ") ?? id,
    changes: state.active,
    done: state.done.size,
    pace: state.pace.overall,
  });
  log(`tailored walkthrough: asking the AI (${why})`);
  return queueRun(
    db,
    accountId,
    TAILOR_JOB,
    json({
      packId: pack.id,
      window,
      basis,
      why,
      lang,
      ...(state.situation
        ? { linked: { uuid: state.situation.uuid, name: state.situation.name } }
        : {}),
      game: gameKey,
      ...input,
    }),
    "schedule",
  );
}
