// Check-ins (3.6). When a task block ends, you say how it went: done, partly (the minutes you did) or
// skipped. The answer settles the block, so the packer counts exactly the time you did, then plans the
// rest again from now. A block with no answer counts for nothing, as before.
import { asAccount, type Db, type Prisma } from "@questline/db";
import { packPlan, type PackSummary } from "./store";

/** How long after a block ends it still asks for a check-in. */
export const CHECKIN_WINDOW_MIN = 6 * 60;
export const NOTE_MAX = 300;

export type Outcome = "done" | "partly" | "skipped";

export class CheckInError extends Error {}

export interface PendingCheckIn {
  blockId: string;
  task: string;
  kind: string;
  goal: string | null;
  question: string | null;
  startsAt: string;
  endsAt: string;
  lengthMin: number;
  /** Minutes to start from: the recorded play session's overlap, or the block's length. */
  suggestedMin: number;
  /** True when a recorded session gave the suggestion. */
  fromSession: boolean;
}

interface Span {
  startedAt: Date;
  endedAt: Date | null;
}

/**
 * The minutes of a block that recorded sessions cover, to the nearest 5, held to the block; null when
 * none overlap. An open session counts up to `now`.
 */
export function sessionMinutes(
  block: { startsAt: Date; endsAt: Date },
  sessions: Span[],
  now: Date,
): number | null {
  const spans = sessions
    .map((s) => [
      Math.max(s.startedAt.getTime(), block.startsAt.getTime()),
      Math.min((s.endedAt ?? now).getTime(), block.endsAt.getTime()),
    ])
    .filter(([a, b]) => b! > a!)
    .sort((x, y) => x![0]! - y![0]!);
  // Overlapping sessions count once.
  let ms = 0;
  let to = -Infinity;
  for (const [a, b] of spans) {
    const from = Math.max(a!, to);
    if (b! > from) ms += b! - from;
    to = Math.max(to, b!);
  }
  if (!ms) return null;
  const min = Math.round(ms / 60_000 / 5) * 5;
  return Math.min(min, (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000) || null;
}

/** Task blocks that ended in the last six hours, not yet answered, oldest first. */
export async function pendingCheckIns(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<PendingCheckIn[]> {
  const since = new Date(now.getTime() - CHECKIN_WINDOW_MIN * 60_000);
  const blocks = await tx.block.findMany({
    where: {
      dayPlan: { accountId },
      taskId: { not: null },
      status: { in: ["PLANNED", "ACTIVE"] },
      checkedAt: null,
      endsAt: { lte: now, gt: since },
    },
    include: { task: { select: { title: true, gameKey: true } } },
    orderBy: { endsAt: "asc" },
    take: 20,
  });
  if (!blocks.length) return [];
  const sessions = await tx.playSession.findMany({
    where: {
      accountId,
      startedAt: { lt: now },
      OR: [{ endedAt: null }, { endedAt: { gt: since } }],
    },
    select: { gameKey: true, startedAt: true, endedAt: true },
    take: 200,
  });
  return blocks.map((b) => {
    const length = (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000;
    const game = b.task?.gameKey ?? null;
    const seen = game
      ? sessionMinutes(
          b,
          sessions.filter((s) => s.gameKey === game),
          now,
        )
      : null;
    return {
      blockId: b.id,
      task: b.task?.title ?? b.kind,
      kind: b.kind,
      goal: b.goal,
      question: b.checkIn,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      lengthMin: length,
      suggestedMin: seen ?? length,
      fromSession: seen !== null,
    };
  });
}

export interface CheckInInput {
  outcome: Outcome;
  /** For "partly": the minutes done, 5 to just under the block's length. */
  minutes?: number;
  note?: string;
}

export interface CheckInResult {
  blockId: string;
  status: "DONE" | "SKIPPED";
  doneMin: number;
  /** The re-plan that followed. */
  plan: PackSummary;
}

/**
 * Settles one block, then plans again from `now`. Done keeps the block as it is; partly shortens it to
 * the minutes done (the packer counts a block's length as the time spent, and the freed time goes back
 * to the pool); skipped counts nothing. Blocks done, started or answered never move.
 */
export async function answerCheckIn(
  db: Db,
  accountId: string,
  blockId: string,
  input: CheckInInput,
  now = new Date(),
): Promise<CheckInResult | null> {
  const note = input.note?.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) || null;
  const settled = await asAccount(db, accountId, async (tx) => {
    const b = await tx.block.findFirst({ where: { id: blockId, dayPlan: { accountId } } });
    if (!b) return null;
    if (!b.taskId) throw new CheckInError("Only task blocks have a check-in.");
    if (b.checkedAt) throw new CheckInError("This block was already checked in.");
    if (b.startsAt.getTime() > now.getTime()) throw new CheckInError("This block has not started.");
    const length = (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000;
    let status: "DONE" | "SKIPPED" = "DONE";
    let doneMin = length;
    let endsAt = b.endsAt;
    if (input.outcome === "skipped") {
      status = "SKIPPED";
      doneMin = 0;
    } else if (input.outcome === "partly") {
      const m = input.minutes;
      if (!Number.isInteger(m) || m! < 5 || m! >= length)
        throw new CheckInError(`Partly is 5 minutes to under ${length}: say how many you did.`);
      doneMin = m!;
      endsAt = new Date(b.startsAt.getTime() + m! * 60_000);
    } else if (input.outcome !== "done") {
      throw new CheckInError("The answer is done, partly or skipped.");
    }
    await tx.block.update({
      where: { id: b.id },
      data: { status, endsAt, doneMin, checkedAt: now, checkNote: note },
    });
    return { status, doneMin };
  });
  if (!settled) return null;
  const plan = await packPlan(db, accountId, now);
  return { blockId, ...settled, plan };
}
