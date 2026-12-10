// The AI's 3D models for the builds library (5.12), driven by the runner. While RUNNER_STRUCTURE is on, it
// queues one `structure` job at a time for the next build (in walkthrough order) that has no model, or
// only its machines in a row. A finished run's drawing goes through `checkAiStructure` (the pack's
// blocks, no creative or admin block, 32 a side, 4,096 blocks, every machine placed); what passes waits
// as a proposal on the owner's account, reviewed on the build's page. A drawing turned down is tried
// again with the reason, up to three times a build. Once the owner accepts, the model is published as the
// build's shared structure, unless the owner's own upload or capture came first. That last part runs
// whether RUNNER_STRUCTURE is on or not, so an answer is never stuck.
//
// Two connections, as for the builds: `db` is the runner's own (the restricted app role once it is set
// up), for runs and proposals; `packDb` owns the shared tables (DATABASE_URL), for the structures.
import type { Prisma } from "@questline/db";
import { asAccount, type Db } from "@questline/db";
import {
  AI_STRUCTURE_LIMITS,
  aiStructureInput,
  asStructureOps,
  checkAiStructure,
  currentPack,
  GAME_KEY,
  STRUCTURE_PROPOSAL,
  type AiStructureAnswer,
  type Build,
  type StructureGap,
  type StructureOps,
} from "@questline/minecraft";
import { loadBuilds } from "@questline/minecraft/builds-store";
import { questlineDraws } from "@questline/minecraft/library";
import {
  blockLooks,
  publishStructure,
  structureSources,
} from "@questline/minecraft/structures-store";
import { queueRun } from "./store";

export const STRUCTURE_JOB = "structure";
/** After a run that did not finish well, wait this long before queueing the next one. */
export const BACKOFF_MS = 30 * 60_000;

type Input = {
  packId: string;
  key: string;
  replaces: StructureGap;
  applied?: boolean;
  /** Why the drawing was turned down, or why it was not used. */
  error?: string;
  proposal?: string;
  /** The AI did not know how the build looks: it is not asked again. */
  declined?: boolean;
};

const asInput = (v: unknown): Input | null => {
  const i = v as Input | null;
  return i && typeof i.packId === "string" && typeof i.key === "string" ? i : null;
};

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const WAITING = ["QUEUED", "AWAITING_APPROVAL", "RUNNING", "WAITING_FOR_USER"] as const;

/** The blocks a drawing and a build name, as the pack's files describe them. */
async function looksFor(packDb: Db, packId: string, build: Build, result: unknown) {
  const palette = (result as AiStructureAnswer | null)?.structure?.palette;
  const ids = [
    ...build.machines.map((m) => m.item),
    ...build.materials.map((m) => m.item),
    ...(Array.isArray(palette) ? palette.map((p) => String(p?.block ?? "")) : []),
  ].filter(Boolean);
  return blockLooks(packDb, packId, ids);
}

/**
 * Turns finished runs into proposals: each drawing is checked against its build as it is now. Returns
 * how many were kept and turned down.
 */
export async function proposeFinishedStructures(
  db: Db,
  packDb: Db,
  accountId: string,
  log: (msg: string) => void = () => {},
) {
  const runs = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: { accountId, job: STRUCTURE_JOB, outcome: "OK" },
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
    const done = (more: Partial<Input>) =>
      asAccount(db, accountId, (tx) =>
        tx.aiRun.update({
          where: { id: run.id },
          data: { input: json({ ...input, applied: true, ...more }) },
        }),
      );
    const row = await packDb.packBuild.findUnique({
      where: { packId_key: { packId: input.packId, key: input.key } },
      select: { content: true },
    });
    const source = (await structureSources(packDb, input.packId)).get(input.key);
    const gone = !row
      ? "the build is not in the library any more"
      : source === "upload" || source === "capture"
        ? "the owner's own model came first"
        : null;
    if (gone) {
      await done({ error: gone });
      log(`structure for ${input.key} not used: ${gone}`);
      continue;
    }
    if ((run.result as AiStructureAnswer | null)?.structure === null) {
      await done({ declined: true });
      log(`structure for ${input.key}: the AI does not know how it looks`);
      continue;
    }
    const build = row!.content as unknown as Build;
    const looks = await looksFor(packDb, input.packId, build, run.result);
    const res = checkAiStructure(run.result, {
      look: (b) => looks[b],
      machines: build.machines.map((m) => m.item),
      parts: [...build.machines, ...build.materials].map((m) => m.item),
    });
    if ("error" in res) {
      await done({ error: res.error });
      log(`structure for ${input.key} turned down: ${res.error}`);
      rejected++;
      continue;
    }
    const ops: StructureOps = {
      kind: STRUCTURE_PROPOSAL,
      packId: input.packId,
      key: input.key,
      title: build.title,
      replaces: input.replaces,
      structure: res.structure,
      about: res.about,
    };
    const p = await asAccount(db, accountId, (tx) =>
      tx.proposal.create({
        data: { accountId, aiRunId: run.id, ops: json(ops) },
        select: { id: true },
      }),
    );
    await done({ proposal: p.id });
    log(
      `structure for ${input.key} waiting for review ` +
        `(${res.structure.blocks.length} blocks, ${res.structure.size.join("×")})`,
    );
    kept++;
  }
  return { kept, rejected };
}

/**
 * Publishes the models the owner accepted, once per proposal, unless the owner's own upload or capture is
 * there by then. Returns how many were published.
 */
export async function publishAcceptedStructures(db: Db, packDb: Db, accountId: string) {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.proposal.findMany({
      where: { accountId, status: "APPLIED" },
      orderBy: { decidedAt: "asc" },
      select: { id: true, ops: true },
    }),
  );
  let written = 0;
  for (const p of rows) {
    const ops = asStructureOps(p.ops);
    if (!ops || ops.published) continue;
    const source = (await structureSources(packDb, ops.packId)).get(ops.key);
    const build = await packDb.packBuild.findUnique({
      where: { packId_key: { packId: ops.packId, key: ops.key } },
      select: { key: true },
    });
    const skipped = !build
      ? "the build is not in the library any more"
      : source === "upload" || source === "capture"
        ? "your own model came first"
        : undefined;
    if (!skipped) {
      await publishStructure(packDb, ops.packId, ops.key, ops.structure, "ai");
      written++;
    }
    await asAccount(db, accountId, (tx) =>
      tx.proposal.update({
        where: { id: p.id },
        data: {
          ops: json({
            ...ops,
            published: { at: new Date().toISOString(), ...(skipped ? { skipped } : {}) },
          }),
        },
      }),
    );
  }
  return written;
}

/**
 * The next build to draw, in walkthrough order: no model first, then machines in a row; never one with
 * a proposal of the AI's (waiting, accepted or turned down), nor one the AI said it cannot draw, nor one
 * whose drawings failed three times.
 */
export async function nextStructureBuild(db: Db, packDb: Db, accountId: string, packId: string) {
  const [runs, proposals] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.aiRun.findMany({
        where: { accountId, job: STRUCTURE_JOB },
        orderBy: { queuedAt: "asc" },
        select: { input: true, outcome: true },
      }),
      tx.proposal.findMany({ where: { accountId }, select: { ops: true } }),
    ]),
  );
  const asked = new Set(
    proposals.flatMap((p) => {
      const o = asStructureOps(p.ops);
      return o && o.packId === packId ? [o.key] : [];
    }),
  );
  const tries = new Map<string, number>();
  const lastError = new Map<string, string>();
  for (const r of runs) {
    const i = asInput(r.input);
    if (!i || i.packId !== packId) continue;
    if ((WAITING as readonly string[]).includes(r.outcome)) {
      asked.add(i.key);
      continue;
    }
    if (i.declined) asked.add(i.key);
    if (r.outcome === "OK" && !i.error) continue;
    tries.set(i.key, (tries.get(i.key) ?? 0) + 1);
    if (i.error) lastError.set(i.key, i.error);
  }
  const [builds, sources] = await Promise.all([
    loadBuilds(packDb, packId),
    structureSources(packDb, packId),
  ]);
  const gap = (key: string): StructureGap | null => {
    const s = sources.get(key);
    if (!s) return "none";
    // Every build but a real one ("library") and the owner's own or accepted (owner's choice, 2026-12-10).
    if (s !== "generated") return null;
    return questlineDraws(key) ? "drawn" : "row";
  };
  const open = builds.filter(
    (b) => gap(b.key) && !asked.has(b.key) && (tries.get(b.key) ?? 0) < AI_STRUCTURE_LIMITS.tries,
  );
  // No model first, then machines in a row, then Questline's own drawings; walkthrough order in each.
  const build =
    open.find((b) => gap(b.key) === "none") ?? open.find((b) => gap(b.key) === "row") ?? open[0];
  if (!build) return null;
  const looks = await blockLooks(
    packDb,
    packId,
    [...build.machines, ...build.materials].map((m) => m.item),
  );
  return {
    key: build.key,
    replaces: gap(build.key)!,
    input: aiStructureInput(build, (b) => looks[b], lastError.get(build.key)),
  };
}

/**
 * One look: turn finished runs into proposals and publish what the owner accepted; then, while enabled,
 * queue the next build when nothing is being drawn now and the last run did not fail lately. Returns the
 * run id queued, if any.
 */
export async function structureTick(
  db: Db,
  packDb: Db,
  accountId: string,
  enabled: boolean,
  now: Date,
  log: (msg: string) => void = () => {},
  gameKey = GAME_KEY,
): Promise<string | null> {
  const { kept, rejected } = await proposeFinishedStructures(db, packDb, accountId, log);
  if (kept || rejected) log(`3D models: ${kept} waiting for review, ${rejected} turned down`);
  const written = await publishAcceptedStructures(db, packDb, accountId);
  if (written) log(`3D models: ${written} of the AI's published`);
  if (!enabled) return null;

  const waiting = await asAccount(db, accountId, (tx) =>
    tx.aiRun.count({ where: { accountId, job: STRUCTURE_JOB, outcome: { in: [...WAITING] } } }),
  );
  if (waiting > 0) return null;
  const recent = await asAccount(db, accountId, (tx) =>
    tx.aiRun.findMany({
      where: {
        accountId,
        job: STRUCTURE_JOB,
        queuedAt: { gte: new Date(now.getTime() - BACKOFF_MS) },
      },
      select: { outcome: true },
    }),
  );
  if (recent.some((r) => r.outcome !== "OK")) return null;

  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  // Without the pack's block looks (blocks:import), no block can pass the list.
  if (!(await packDb.packBlock.count({ where: { packId: pack.id }, take: 1 }))) return null;
  const next = await nextStructureBuild(db, packDb, accountId, pack.id);
  if (!next) return null;
  return queueRun(
    db,
    accountId,
    STRUCTURE_JOB,
    {
      packId: pack.id,
      key: next.key,
      replaces: next.replaces,
      game: gameKey,
      ...next.input,
    } as unknown as Prisma.InputJsonValue,
    "schedule",
  );
}
