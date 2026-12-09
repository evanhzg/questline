// The Now card (3.7): the block you are in, with its goal, and what comes next. Start marks it
// under way; Extend gives it more time and plans the rest again; finishing is the 3.6 check-in.
import { asAccount, type Db, type Prisma } from "@questline/db";
import { packPlan, type PackSummary } from "./store";
import { WORK_KIND } from "./pack";

export const EXTEND_STEPS = [15, 30] as const;
/** The most a block can be started ahead of its time. */
export const EARLY_START_MIN = 15;

export class NowError extends Error {}

export interface NowBlock {
  blockId: string;
  /** The task's title; null for work. */
  task: string | null;
  kind: string;
  goal: string | null;
  successCriterion: string | null;
  checkIn: string | null;
  startsAt: string;
  endsAt: string;
  status: "PLANNED" | "ACTIVE";
  lengthMin: number;
}

export interface NowState {
  at: string;
  /** The block under way, or that should be; a task block wins over work. */
  current: NowBlock | null;
  /** The next task block, after this moment and not the current one. */
  next: NowBlock | null;
  /** Blocks that ended and wait for a check-in. */
  waiting: number;
}

interface Row {
  id: string;
  taskId: string | null;
  task: { title: string } | null;
  kind: string;
  goal: string | null;
  successCriterion: string | null;
  checkIn: string | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
  checkedAt: Date | null;
}

const view = (b: Row): NowBlock => ({
  blockId: b.id,
  task: b.task?.title ?? null,
  kind: b.kind,
  goal: b.goal,
  successCriterion: b.successCriterion,
  checkIn: b.checkIn,
  startsAt: b.startsAt.toISOString(),
  endsAt: b.endsAt.toISOString(),
  status: b.status === "ACTIVE" ? "ACTIVE" : "PLANNED",
  lengthMin: (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000,
});

/** Picks the current and the next block from blocks in time order. Pure. */
export function pickNow(
  rows: Row[],
  now: Date,
): { current: NowBlock | null; next: NowBlock | null } {
  const open = rows.filter(
    (b) => (b.status === "PLANNED" || b.status === "ACTIVE") && !b.checkedAt,
  );
  const t = now.getTime();
  const here = open.filter((b) => b.startsAt.getTime() <= t && b.endsAt.getTime() > t);
  const current = here.find((b) => b.taskId) ?? here[0] ?? null;
  const next = open.find((b) => b.taskId && b.startsAt.getTime() > t && b !== current) ?? null;
  return { current: current ? view(current) : null, next: next ? view(next) : null };
}

export async function loadNow(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<NowState> {
  const rows = await tx.block.findMany({
    where: {
      dayPlan: { accountId },
      endsAt: { gt: new Date(now.getTime() - 6 * 3_600_000) },
      startsAt: { lt: new Date(now.getTime() + 36 * 3_600_000) },
    },
    include: { task: { select: { title: true } } },
    orderBy: { startsAt: "asc" },
    take: 200,
  });
  const waiting = rows.filter(
    (b) =>
      b.taskId &&
      !b.checkedAt &&
      (b.status === "PLANNED" || b.status === "ACTIVE") &&
      b.endsAt.getTime() <= now.getTime(),
  ).length;
  return { at: now.toISOString(), ...pickNow(rows, now), waiting };
}

/** Marks a task block under way. A block can be started up to 15 minutes before its time. */
export async function startBlock(
  db: Db,
  accountId: string,
  blockId: string,
  now = new Date(),
): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const b = await tx.block.findFirst({ where: { id: blockId, dayPlan: { accountId } } });
    if (!b) return false;
    if (!b.taskId) throw new NowError("Only task blocks are started.");
    if (b.status !== "PLANNED") throw new NowError("This block is not waiting to start.");
    if (b.endsAt.getTime() <= now.getTime()) throw new NowError("This block is over: check in.");
    if (b.startsAt.getTime() - now.getTime() > EARLY_START_MIN * 60_000)
      throw new NowError(
        `It starts at the planned time; you can start ${EARLY_START_MIN} minutes early.`,
      );
    await tx.block.update({ where: { id: b.id }, data: { status: "ACTIVE" } });
    return true;
  });
}

export interface ExtendResult {
  endsAt: string;
  plan: PackSummary;
}

/**
 * Gives the block under way more time, then plans the rest again from now. Task blocks that the new
 * time covers are replaced by the re-plan; work, or a block you already started, stops it.
 */
export async function extendBlock(
  db: Db,
  accountId: string,
  blockId: string,
  minutes: number,
  now = new Date(),
): Promise<ExtendResult | null> {
  if (!(EXTEND_STEPS as readonly number[]).includes(minutes))
    throw new NowError(`Extend by ${EXTEND_STEPS.join(" or ")} minutes.`);
  const endsAt = await asAccount(db, accountId, async (tx) => {
    const b = await tx.block.findFirst({ where: { id: blockId, dayPlan: { accountId } } });
    if (!b) return null;
    if (!b.taskId) throw new NowError("Only task blocks can be extended.");
    if (b.checkedAt || (b.status !== "PLANNED" && b.status !== "ACTIVE"))
      throw new NowError("This block is settled.");
    if (b.startsAt.getTime() > now.getTime() || b.endsAt.getTime() <= now.getTime())
      throw new NowError("Only the block under way can be extended.");
    const to = new Date(b.endsAt.getTime() + minutes * 60_000);
    const clash = await tx.block.findFirst({
      where: {
        dayPlan: { accountId },
        id: { not: b.id },
        status: { not: "SKIPPED" },
        startsAt: { lt: to },
        endsAt: { gt: b.endsAt },
        OR: [{ taskId: null }, { status: { in: ["ACTIVE", "DONE"] } }],
      },
      select: { kind: true, startsAt: true },
    });
    if (clash)
      throw new NowError(
        clash.kind === WORK_KIND
          ? "Work comes right after this block."
          : "Another block is already under way after this one.",
      );
    // Under way from now on, so the re-plan keeps it.
    await tx.block.update({ where: { id: b.id }, data: { endsAt: to, status: "ACTIVE" } });
    return to;
  });
  if (!endsAt) return null;
  const plan = await packPlan(db, accountId, now);
  return { endsAt: endsAt.toISOString(), plan };
}
