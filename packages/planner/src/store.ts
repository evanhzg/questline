// The planner against the database: the days as the account's inputs make them, and the packer's
// blocks stored in them. Shared by the web app (the Plan button) and the runner (the nightly re-plan).
// Every query runs as the account, so row-level security keeps each account to its own rows.
import { asAccount, type Db, type Prisma } from "@questline/db";
import {
  KINDS,
  normalizeWindows,
  resolveWeek,
  templateDays,
  type DayView,
  type Kind,
  type Play,
  type Window,
} from "./availability";
import { pack, type PackTask, type Unplaced } from "./pack";
import { checkSettings, packOptionsOf, playOf, readSettings, type PlanSettings } from "./settings";
import { addDays, atMinute, dayAtUtc, dayIn, isTimeZone, utcDay } from "./time";

/** Days the packer plans: today and the six after it. */
export const PLAN_DAYS = 7;

/** Short names for blocks; a game not listed here shows its pack name. */
const GAME_LABELS: Record<string, string> = { mw4: "COD MW4", gta6: "GTA 6" };

/** The server's zone, for an account that has not set one. */
export function serverZone(): string {
  const env = process.env.TZ;
  if (env && isTimeZone(env)) return env;
  const intl = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return intl && isTimeZone(intl) ? intl : "UTC";
}

export async function accountZone(
  db: Db,
  accountId: string,
): Promise<{ tz: string; set: boolean }> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUnique({ where: { id: accountId }, select: { timezone: true } }),
  );
  const tz = a?.timezone;
  return tz && isTimeZone(tz) ? { tz, set: true } : { tz: serverZone(), set: false };
}

/** Windows as stored in a date's exception; anything that does not read as windows is no windows. */
export function storedWindows(raw: unknown): Window[] {
  if (!Array.isArray(raw) || raw.length > 48) return [];
  const ok = raw.every(
    (w) =>
      w &&
      typeof w === "object" &&
      Number.isInteger(w.startMin) &&
      Number.isInteger(w.endMin) &&
      (KINDS as readonly string[]).includes(w.kind),
  );
  if (!ok) return [];
  try {
    return normalizeWindows(
      raw.map((w) => ({ startMin: w.startMin, endMin: w.endMin, kind: w.kind as Kind })),
    );
  } catch {
    return [];
  }
}

/** The account's packer settings (3.4.1), defaults for anything not set. */
export async function getSettings(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<PlanSettings> {
  const a = await tx.account.findUnique({ where: { id: accountId }, select: { planner: true } });
  return readSettings(a?.planner);
}

/** Saves a full set of settings. Throws SettingsError when one does not check. */
export async function saveSettings(
  db: Db,
  accountId: string,
  settings: PlanSettings,
): Promise<PlanSettings> {
  const clean = checkSettings(settings);
  await asAccount(db, accountId, (tx) =>
    tx.account.update({
      where: { id: accountId },
      data: { planner: clean as unknown as Prisma.InputJsonValue },
    }),
  );
  return clean;
}

/** Seven days from `start`: the template, the dates that replace it, and the calendar events. */
export async function loadDays(
  tx: Prisma.TransactionClient,
  accountId: string,
  start: string,
  tz: string,
  play?: Play,
): Promise<DayView[]> {
  const end = addDays(start, 7);
  const [rules, exceptions, events] = await Promise.all([
    tx.availabilityRule.findMany({
      where: { accountId },
      orderBy: [{ weekday: "asc" }, { startMin: "asc" }],
    }),
    tx.availabilityDay.findMany({
      where: { accountId, day: { gte: dayAtUtc(start), lt: dayAtUtc(end) } },
    }),
    tx.fixedEvent.findMany({
      // A day either side covers every zone, and all-day events kept at UTC midnight.
      where: {
        accountId,
        startsAt: { lt: dayAtUtc(addDays(end, 1)) },
        endsAt: { gt: dayAtUtc(addDays(start, -1)) },
      },
      include: { feed: { select: { name: true } } },
      orderBy: { startsAt: "asc" },
      take: 2000,
    }),
  ]);
  const template = templateDays(
    rules
      .filter(
        (r) => r.weekday >= 0 && r.weekday < 7 && (KINDS as readonly string[]).includes(r.kind),
      )
      .map((r) => ({ ...r, kind: r.kind as Kind })),
  );
  return resolveWeek({
    start,
    tz,
    play,
    rules: template.flatMap((d, weekday) => d.map((w) => ({ ...w, weekday }))),
    exceptions: exceptions.map((x) => ({
      day: utcDay(x.day),
      windows: storedWindows(x.windows),
      note: x.note,
    })),
    events: events.map((e) => ({
      id: e.id,
      title: e.title,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      allDay: e.allDay,
      busy: e.busy,
      feed: e.feed?.name,
    })),
  });
}

export interface PackSummary {
  /** The first and last day planned. */
  from: string;
  to: string;
  /** Blocks in those days after packing, work included. */
  blocks: number;
  /** Task blocks per day, for the nightly job to know whether a day has anything to give goals to. */
  taskBlocks: Record<string, number>;
  /** Minutes of tasks planned. */
  plannedMin: number;
  created: number;
  removed: number;
  /** Tasks with time left over, due ones first. */
  unplaced: Unplaced[];
}

/**
 * Plans today and the six days after it. A re-plan replaces only blocks still PLANNED that have
 * not started; a new block with the same task, kind and times as an old one keeps the old one, so
 * its id (the calendar feed's UID) and the goal the nightly pass gave it stay.
 */
export async function packPlan(db: Db, accountId: string, now = new Date()): Promise<PackSummary> {
  const { tz } = await accountZone(db, accountId);
  const from = dayIn(now, tz);
  const to = addDays(from, PLAN_DAYS - 1);
  const rangeStart = atMinute(from, 0, tz);
  const rangeEnd = atMinute(to, 1440, tz);

  return asAccount(db, accountId, async (tx) => {
    // The Plan button and the nightly re-plan take turns on one account.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`plan:${accountId}`}))`;
    const settings = await getSettings(tx, accountId);
    const days = await loadDays(tx, accountId, from, tz, playOf(settings));
    const [tasks, games, existing] = await Promise.all([
      tx.task.findMany({
        where: { accountId, status: { in: ["TODO", "DOING"] } },
        select: {
          id: true,
          title: true,
          gameKey: true,
          project: true,
          estimateMin: true,
          priority: true,
          dueAt: true,
          createdAt: true,
          planWeekdays: true,
          planFromMin: true,
          planToMin: true,
        },
        take: 500,
      }),
      tx.game.findMany({ select: { key: true, name: true } }),
      tx.block.findMany({
        where: { dayPlan: { accountId }, startsAt: { gte: rangeStart, lt: rangeEnd } },
        select: {
          id: true,
          taskId: true,
          kind: true,
          startsAt: true,
          endsAt: true,
          status: true,
        },
      }),
    ]);
    const replaceable = existing.filter(
      (b) => b.status === "PLANNED" && b.startsAt.getTime() >= now.getTime(),
    );
    const kept = existing.filter((b) => !replaceable.includes(b));
    // Time spent: blocks done or under way, and a planned one that has started and not ended.
    // A planned block that ended counts for nothing until its check-in (3.6) says how it went.
    const spent = new Map<string, number>();
    for (const b of kept) {
      const going = b.status === "PLANNED" && b.endsAt.getTime() > now.getTime();
      if (!b.taskId || !(b.status === "DONE" || b.status === "ACTIVE" || going)) continue;
      const min = (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000;
      spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + min);
    }
    const gameName = new Map(games.map((g) => [g.key, g.name]));
    const packTasks: PackTask[] = tasks.map((t) => ({
      id: t.id,
      title: t.title,
      group: t.gameKey ? `game:${t.gameKey}` : t.project ? `project:${t.project}` : `task:${t.id}`,
      label: t.gameKey
        ? (GAME_LABELS[t.gameKey] ?? gameName.get(t.gameKey) ?? t.gameKey)
        : (t.project ?? "Task"),
      estimateMin: t.estimateMin,
      priority: t.priority,
      dueAt: t.dueAt,
      createdAt: t.createdAt,
      spentMin: spent.get(t.id) ?? 0,
      weekdays: t.planWeekdays,
      fromMin: t.planFromMin,
      toMin: t.planToMin,
    }));
    const result = pack(days, packTasks, kept, {
      now,
      until: rangeEnd,
      ...packOptionsOf(settings),
    });

    const key = (b: { taskId: string | null; kind: string; startsAt: Date; endsAt: Date }) =>
      `${b.taskId ?? ""}|${b.kind}|${b.startsAt.getTime()}|${b.endsAt.getTime()}`;
    const old = new Map(replaceable.map((b) => [key(b), b.id]));
    const fresh = result.blocks.filter((b) => !old.delete(key(b)));
    const stale = [...old.values()];
    if (stale.length) await tx.block.deleteMany({ where: { id: { in: stale } } });

    const planIds = new Map<string, string>();
    for (const day of new Set(fresh.map((b) => b.day))) {
      const plan = await tx.dayPlan.upsert({
        where: { accountId_day: { accountId, day: dayAtUtc(day) } },
        create: { accountId, day: dayAtUtc(day) },
        update: {},
        select: { id: true },
      });
      planIds.set(day, plan.id);
    }
    if (fresh.length) {
      await tx.block.createMany({
        data: fresh.map((b) => ({
          dayPlanId: planIds.get(b.day)!,
          taskId: b.taskId,
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          kind: b.kind,
          goal: b.goal,
        })),
      });
    }

    const taskBlocks: Record<string, number> = {};
    let plannedMin = 0;
    for (const b of result.blocks) {
      if (!b.taskId) continue;
      taskBlocks[b.day] = (taskBlocks[b.day] ?? 0) + 1;
      plannedMin += (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000;
    }
    return {
      from,
      to,
      blocks: kept.length + result.blocks.length,
      taskBlocks,
      plannedMin,
      created: fresh.length,
      removed: stale.length,
      unplaced: [...result.unplaced].sort(
        (a, b) => Number(b.reason === "due") - Number(a.reason === "due"),
      ),
    };
  });
}

export interface BlockView {
  id: string;
  day: string;
  startsAt: string;
  endsAt: string;
  kind: string;
  status: string;
  task: { id: string; title: string; gameKey: string | null } | null;
  goal: string | null;
  successCriterion: string | null;
  checkIn: string | null;
}

/** The blocks of the days from `start` to `end` (exclusive), in time order. */
export async function blocksBetween(
  tx: Prisma.TransactionClient,
  accountId: string,
  start: string,
  end: string,
): Promise<BlockView[]> {
  const rows = await tx.block.findMany({
    where: { dayPlan: { accountId, day: { gte: dayAtUtc(start), lt: dayAtUtc(end) } } },
    include: {
      dayPlan: { select: { day: true } },
      task: { select: { id: true, title: true, gameKey: true } },
    },
    orderBy: { startsAt: "asc" },
    take: 2000,
  });
  return rows.map((b) => ({
    id: b.id,
    day: utcDay(b.dayPlan.day),
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    kind: b.kind,
    status: b.status,
    task: b.task,
    goal: b.goal,
    successCriterion: b.successCriterion,
    checkIn: b.checkIn,
  }));
}
