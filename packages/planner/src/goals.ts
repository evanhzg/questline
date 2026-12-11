// The nightly AI goal pass (3.4): the day's blocks as the AI reads them, and the validator its goals
// go through. What passes goes through the planner's autonomy level (7.1, `submitChanges`): at L2 and
// up the goals apply at once, each recorded as an applied proposal and a revision, so the ledger shows
// them and each one can be undone; at L1 they wait for review; at L0 none is written.
import { asAccount, type Db, type Prisma } from "@questline/db";
import { GOAL_REASON, GOALS_KIND, markGoalUndone, submitChanges, type Change } from "./autonomy";
import { accountZone } from "./store";
import { atMinute, dayAtUtc, hhmm, isDay, wallClock } from "./time";

/** Longest goal, success criterion and check-in question, in characters. */
export const GOAL_MAX = 200;
export const LINE_MAX = 160;
/** Most blocks one call can give goals to: a day has 48 half-hours. */
export const MAX_GOALS_PER_CALL = 48;
/** The change budget: goal sets one account takes in 24 hours, whatever wrote them. */
export const MAX_GOAL_SETS_PER_DAY = 6;
/** What the proposal and revision rows carry, to tell goal sets from other changes. */
export { GOALS_KIND };
const REASON = GOAL_REASON;

export interface GoalInput {
  blockId: string;
  goal: string;
  successCriterion: string;
  checkIn: string;
}

type Fields = { goal: string | null; successCriterion: string | null; checkIn: string | null };

const clean = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

export interface ScheduleBlock {
  blockId: string;
  start: string;
  end: string;
  minutes: number;
  kind: string;
  status: string;
  task: {
    id: string;
    title: string;
    detail: string | null;
    gameKey: string | null;
    project: string | null;
    estimateMin: number | null;
    priority: number;
    dueAt: Date | null;
  } | null;
  goal: string | null;
  successCriterion: string | null;
  checkIn: string | null;
}

export interface Schedule {
  day: string;
  timezone: string;
  blocks: ScheduleBlock[];
  /** Calendar events that day, for context: they are not blocks and take no goals. */
  events: { title: string; start: string; end: string; allDay: boolean }[];
}

/** One day's blocks and events, times as the account's clock shows them. */
export async function scheduleFor(
  db: Db,
  accountId: string,
  day: string,
): Promise<Schedule | null> {
  if (!isDay(day)) return null;
  const { tz } = await accountZone(db, accountId);
  const from = atMinute(day, 0, tz);
  const to = atMinute(day, 1440, tz);
  const clock = (d: Date) => {
    if (d.getTime() >= to.getTime()) return "24:00";
    const w = wallClock(d, tz);
    return hhmm(w.hour * 60 + w.minute);
  };
  const [blocks, events] = await asAccount(db, accountId, (tx) =>
    Promise.all([
      tx.block.findMany({
        where: { dayPlan: { accountId, day: dayAtUtc(day) } },
        include: {
          task: {
            select: {
              id: true,
              title: true,
              detail: true,
              gameKey: true,
              project: true,
              estimateMin: true,
              priority: true,
              dueAt: true,
            },
          },
        },
        orderBy: { startsAt: "asc" },
      }),
      tx.fixedEvent.findMany({
        where: {
          accountId,
          OR: [
            { allDay: false, startsAt: { lt: to }, endsAt: { gt: from } },
            { allDay: true, startsAt: { lte: dayAtUtc(day) }, endsAt: { gt: dayAtUtc(day) } },
          ],
        },
        orderBy: { startsAt: "asc" },
        take: 50,
      }),
    ]),
  );
  return {
    day,
    timezone: tz,
    blocks: blocks.map((b) => ({
      blockId: b.id,
      start: clock(b.startsAt),
      end: clock(b.endsAt),
      minutes: Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000),
      kind: b.kind,
      status: b.status,
      task: b.task && {
        ...b.task,
        detail:
          b.task.detail && b.task.detail.length > 500
            ? `${b.task.detail.slice(0, 500)}...`
            : b.task.detail,
      },
      goal: b.goal,
      successCriterion: b.successCriterion,
      checkIn: b.checkIn,
    })),
    events: events.map((e) => ({
      title: e.title,
      start: e.allDay ? "all day" : clock(e.startsAt < from ? from : e.startsAt),
      end: e.allDay ? "all day" : clock(e.endsAt),
      allDay: e.allDay,
    })),
  };
}

export interface GoalResult {
  applied: number;
  /** Goals waiting for review: the planner is at L1, or the block's task is locked. */
  waiting: number;
  /** Blocks the validator turned down, and why. */
  refused: { blockId: string; why: string }[];
  proposalId: string | null;
}

export class GoalBudgetError extends Error {}

/**
 * The validator. A goal is taken only for a block of this account that has a task, is still
 * planned and has not ended; every text is trimmed to one line and capped. What passes goes through
 * the planner's autonomy level: applied at once with a revision per block (L2, the default), waiting
 * for review (L1, or a locked task), or turned down (L0).
 */
export async function applyBlockGoals(
  db: Db,
  accountId: string,
  input: { reason: string; goals: GoalInput[]; runId: string | null },
  now = new Date(),
): Promise<GoalResult> {
  return asAccount(db, accountId, async (tx) => {
    const recent = await tx.proposal.count({
      where: {
        accountId,
        createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) },
        ops: { path: ["kind"], equals: GOALS_KIND },
      },
    });
    if (recent >= MAX_GOAL_SETS_PER_DAY) {
      throw new GoalBudgetError(
        `${recent} goal sets were already written in the last 24 hours. Do not set goals again; put anything else in your result.`,
      );
    }
    const goals = input.goals.slice(0, MAX_GOALS_PER_CALL);
    const blocks = await tx.block.findMany({
      where: { id: { in: goals.map((g) => g.blockId) }, dayPlan: { accountId } },
      select: {
        id: true,
        dayPlanId: true,
        taskId: true,
        status: true,
        endsAt: true,
        goal: true,
        successCriterion: true,
        checkIn: true,
      },
    });
    const byId = new Map(blocks.map((b) => [b.id, b]));
    const seen = new Set<string>();
    const refused: GoalResult["refused"] = [];
    const changes: { blockId: string; dayPlanId: string; before: Fields; after: Fields }[] = [];
    for (const g of goals) {
      const b = byId.get(g.blockId);
      const after: Fields = {
        goal: clean(g.goal, GOAL_MAX),
        successCriterion: clean(g.successCriterion, LINE_MAX),
        checkIn: clean(g.checkIn, LINE_MAX),
      };
      const why = seen.has(g.blockId)
        ? "this block is in the list twice"
        : !b
          ? "no block with that id"
          : !b.taskId
            ? "work blocks take no goal"
            : b.status !== "PLANNED"
              ? `the block is ${b.status.toLowerCase()}`
              : b.endsAt.getTime() <= now.getTime()
                ? "the block has ended"
                : !after.goal || !after.successCriterion || !after.checkIn
                  ? "the goal, success criterion and check-in question are all needed"
                  : null;
      seen.add(g.blockId);
      if (why) {
        refused.push({ blockId: g.blockId, why });
        continue;
      }
      changes.push({
        blockId: b!.id,
        dayPlanId: b!.dayPlanId,
        before: { goal: b!.goal, successCriterion: b!.successCriterion, checkIn: b!.checkIn },
        after,
      });
    }
    if (!changes.length) return { applied: 0, waiting: 0, refused, proposalId: null };

    const sets: Change[] = changes.map(({ blockId, before, after }) => ({
      op: "set_block_goal",
      blockId,
      before,
      after,
    }));
    const res = await submitChanges(
      tx,
      accountId,
      { reason: input.reason, changes: sets, runId: input.runId, kind: GOALS_KIND },
      now,
    );
    for (const r of res.refused) refused.push({ blockId: changes[r.index]!.blockId, why: r.why });
    if (input.runId && res.applied) {
      const gone = new Set(res.refused.map((r) => r.index));
      await tx.dayPlan.updateMany({
        where: {
          id: { in: [...new Set(changes.filter((_, i) => !gone.has(i)).map((c) => c.dayPlanId))] },
          accountId,
        },
        data: { aiRunId: input.runId },
      });
    }
    return {
      applied: res.applied,
      waiting: res.waiting,
      refused,
      proposalId: res.appliedIds[0] ?? res.waitingIds[0] ?? null,
    };
  });
}

/** The blocks among `ids` whose goal is the AI's, as last written: those can be undone. */
export async function aiGoalBlocks(
  tx: Prisma.TransactionClient,
  accountId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tx.revision.findMany({
    where: { accountId, entity: { in: ids.map((id) => `block:${id}`) } },
    orderBy: { createdAt: "desc" },
    select: { entity: true, actor: true, reason: true },
  });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.entity)) latest.set(r.entity, r);
  return new Set(
    [...latest.values()]
      .filter((r) => r.actor === "AI" && r.reason === REASON)
      .map((r) => r.entity.slice("block:".length)),
  );
}

const fieldsOf = (raw: unknown): Fields | null => {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const pick = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  return {
    goal: pick("goal"),
    successCriterion: pick("successCriterion"),
    checkIn: pick("checkIn"),
  };
};

/** Puts back what the block had before the AI's goal. False when its goal is not the AI's. */
export async function revertBlockGoal(
  db: Db,
  accountId: string,
  blockId: string,
  now = new Date(),
): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const block = await tx.block.findFirst({
      where: { id: blockId, dayPlan: { accountId } },
      select: { id: true, goal: true, successCriterion: true, checkIn: true },
    });
    if (!block) return false;
    const last = await tx.revision.findFirst({
      where: { accountId, entity: `block:${blockId}` },
      orderBy: { createdAt: "desc" },
    });
    const before = fieldsOf(last?.before);
    if (!last || last.actor !== "AI" || last.reason !== REASON || !before) return false;
    const current: Fields = {
      goal: block.goal,
      successCriterion: block.successCriterion,
      checkIn: block.checkIn,
    };
    await tx.block.update({ where: { id: blockId }, data: before });
    await tx.revision.create({
      data: {
        accountId,
        entity: `block:${blockId}`,
        before: json(current),
        after: json(before),
        actor: "USER",
        aiRunId: last.aiRunId,
        reason: "reverted",
        createdAt: now,
      },
    });
    await markGoalUndone(tx, accountId, blockId, now);
    return true;
  });
}
