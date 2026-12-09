// Planner inputs (3.1): the weekly template, dates that replace it, the account's time zone, and the
// calendar feeds it subscribes to. Every read and write runs as the account (row-level security).
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import {
  addDays,
  CalendarError,
  dayAtUtc,
  dayIn,
  isDay,
  isTimeZone,
  KINDS,
  mondayOf,
  normalizeWindows,
  parseCalendar,
  resolveWeek,
  templateDays,
  templateRules,
  utcDay,
  type DayView,
  type ParsedCalendar,
  type Window,
} from "@questline/planner";
import { FeedError, fetchFeed, normalizeFeedUrl } from "@questline/planner/fetch";
import { isUniqueViolation } from "./readings";

export const MAX_FEEDS = 10;
/** Events are kept from a week back to eight weeks ahead, read again on each refresh. */
export const PAST_DAYS = 7;
export const AHEAD_DAYS = 56;
/** A feed older than this is read again when the planner opens. */
export const STALE_MS = 60 * 60_000;

const windowInput = z.object({
  startMin: z.number().int(),
  endMin: z.number().int(),
  kind: z.enum(KINDS),
});
const windowsInput = z.array(windowInput).max(48);

export const templateInput = z
  .object({ days: z.array(windowsInput).length(7), timezone: z.string().max(64).optional() })
  .strict();
export const dayInput = z
  .object({ windows: windowsInput, note: z.string().trim().max(120).nullish() })
  .strict();
export const zoneInput = z.object({ timezone: z.string().max(64) }).strict();
export const feedInput = z
  .object({ url: z.string().trim().min(1).max(2000), name: z.string().trim().max(60).optional() })
  .strict();
export const refreshInput = z
  .object({ id: z.string().max(40).optional(), stale: z.boolean().optional() })
  .strict();

/** Reads the URL and the calendar text: the network in production, a stub in tests. */
export type Fetcher = (url: string) => Promise<string>;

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

export class InputError extends Error {}

export async function setZone(db: Db, accountId: string, tz: string): Promise<void> {
  if (!isTimeZone(tz)) throw new InputError("Unknown time zone.");
  await asAccount(db, accountId, (tx) =>
    tx.account.update({ where: { id: accountId }, data: { timezone: tz } }),
  );
}

// The weekly template.

export async function getTemplate(db: Db, accountId: string): Promise<Window[][]> {
  const rules = await asAccount(db, accountId, (tx) =>
    tx.availabilityRule.findMany({
      where: { accountId },
      orderBy: [{ weekday: "asc" }, { startMin: "asc" }],
    }),
  );
  return templateDays(
    rules
      .filter(
        (r) => r.weekday >= 0 && r.weekday < 7 && (KINDS as readonly string[]).includes(r.kind),
      )
      .map((r) => ({ ...r, kind: r.kind as Window["kind"] })),
  );
}

/** Replaces the whole template. Throws WindowError when a day's windows do not fit the grid. */
export async function saveTemplate(
  db: Db,
  accountId: string,
  days: Window[][],
  timezone?: string,
): Promise<void> {
  const rules = templateRules(days);
  if (timezone !== undefined && !isTimeZone(timezone)) throw new InputError("Unknown time zone.");
  await asAccount(db, accountId, async (tx) => {
    await tx.availabilityRule.deleteMany({ where: { accountId } });
    if (rules.length)
      await tx.availabilityRule.createMany({ data: rules.map((r) => ({ ...r, accountId })) });
    if (timezone) await tx.account.update({ where: { id: accountId }, data: { timezone } });
  });
}

// Dates that replace the template.

const storedWindows = (raw: unknown): Window[] => {
  const parsed = windowsInput.safeParse(raw);
  if (!parsed.success) return [];
  try {
    return normalizeWindows(parsed.data);
  } catch {
    return [];
  }
};

export async function saveDay(
  db: Db,
  accountId: string,
  day: string,
  windows: Window[],
  note?: string | null,
): Promise<void> {
  if (!isDay(day)) throw new InputError("Not a date.");
  const clean = normalizeWindows(windows);
  const data = { windows: clean as unknown as object, note: note || null };
  await asAccount(db, accountId, (tx) =>
    tx.availabilityDay.upsert({
      where: { accountId_day: { accountId, day: dayAtUtc(day) } },
      create: { accountId, day: dayAtUtc(day), ...data },
      update: data,
    }),
  );
}

/** Puts a date back on the template. */
export async function clearDay(db: Db, accountId: string, day: string): Promise<boolean> {
  if (!isDay(day)) return false;
  const r = await asAccount(db, accountId, (tx) =>
    tx.availabilityDay.deleteMany({ where: { accountId, day: dayAtUtc(day) } }),
  );
  return r.count > 0;
}

// Calendar feeds.

export interface FeedView {
  id: string;
  name: string;
  /** The link with its secret part hidden. */
  link: string;
  lastFetchedAt: string | null;
  lastError: string | null;
  eventCount: number;
}

/** Enough of a link to tell calendars apart, never the secret in it. */
export function maskLink(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname + u.search;
    const tail = path.length > 4 ? path.slice(-4) : "";
    return `${u.host}/…${tail}`;
  } catch {
    return "…";
  }
}

type FeedRow = {
  id: string;
  name: string;
  url: string;
  lastFetchedAt: Date | null;
  lastError: string | null;
  eventCount: number;
};

const feedView = (f: FeedRow): FeedView => ({
  id: f.id,
  name: f.name,
  link: maskLink(f.url),
  lastFetchedAt: f.lastFetchedAt?.toISOString() ?? null,
  lastError: f.lastError,
  eventCount: f.eventCount,
});

export async function listFeeds(db: Db, accountId: string): Promise<FeedView[]> {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.calendarFeed.findMany({ where: { accountId }, orderBy: { createdAt: "asc" } }),
  );
  return rows.map(feedView);
}

const readError = (e: unknown) =>
  e instanceof FeedError || e instanceof CalendarError
    ? e.message
    : "The calendar could not be read.";

async function read(url: string, tz: string, fetcher: Fetcher, now: Date): Promise<ParsedCalendar> {
  const text = await fetcher(url);
  const today = dayIn(now, tz);
  return parseCalendar(text, {
    from: dayAtUtc(addDays(today, -PAST_DAYS - 1)),
    to: dayAtUtc(addDays(today, AHEAD_DAYS + 1)),
    tz,
  });
}

/** Swaps the feed's stored events for what was just read. */
async function store(db: Db, accountId: string, feedId: string, cal: ParsedCalendar, now: Date) {
  try {
    await asAccount(db, accountId, async (tx) => {
      await tx.fixedEvent.deleteMany({ where: { accountId, feedId } });
      if (cal.events.length) {
        await tx.fixedEvent.createMany({
          data: cal.events.map((e) => ({
            accountId,
            feedId,
            title: e.title,
            startsAt: e.startsAt,
            endsAt: e.endsAt,
            allDay: e.allDay,
            busy: e.busy,
            icsUid: e.uid,
          })),
        });
      }
      await tx.calendarFeed.update({
        where: { id: feedId },
        data: {
          lastFetchedAt: now,
          eventCount: cal.events.length,
          lastError: cal.truncated
            ? "Some events were left out: the calendar is very large."
            : null,
        },
      });
    });
  } catch (e) {
    // Two refreshes of one feed at once: the other one stored the same events.
    if (!isUniqueViolation(e)) throw e;
  }
}

export type AddResult = { feed: FeedView } | { error: string };

/** Reads the link first, so only a link that gives a calendar is kept. */
export async function addFeed(
  db: Db,
  accountId: string,
  input: z.infer<typeof feedInput>,
  fetcher: Fetcher = fetchFeed,
  now = new Date(),
): Promise<AddResult> {
  let url: string;
  try {
    url = normalizeFeedUrl(input.url);
  } catch (e) {
    return { error: readError(e) };
  }
  const existing = await asAccount(db, accountId, (tx) =>
    tx.calendarFeed.findMany({ where: { accountId }, select: { url: true } }),
  );
  if (existing.some((f) => f.url === url)) return { error: "This calendar is already added." };
  if (existing.length >= MAX_FEEDS) return { error: `Up to ${MAX_FEEDS} calendars.` };

  const { tz } = await accountZone(db, accountId);
  let cal: ParsedCalendar;
  try {
    cal = await read(url, tz, fetcher, now);
  } catch (e) {
    return { error: readError(e) };
  }
  const name = (input.name || cal.name || new URL(url).hostname).slice(0, 60);
  let id: string;
  try {
    id = (
      await asAccount(db, accountId, (tx) =>
        tx.calendarFeed.create({ data: { accountId, name, url } }),
      )
    ).id;
  } catch (e) {
    if (isUniqueViolation(e)) return { error: "This calendar is already added." };
    throw e;
  }
  await store(db, accountId, id, cal, now);
  const row = await asAccount(db, accountId, (tx) =>
    tx.calendarFeed.findUniqueOrThrow({ where: { id } }),
  );
  return { feed: feedView(row) };
}

/** Reads feeds again: one, the stale ones, or all. A failed read keeps the events it had. */
export async function refreshFeeds(
  db: Db,
  accountId: string,
  which: { id?: string; stale?: boolean } = {},
  fetcher: Fetcher = fetchFeed,
  now = new Date(),
): Promise<number> {
  const feeds = await asAccount(db, accountId, (tx) =>
    tx.calendarFeed.findMany({
      where: {
        accountId,
        ...(which.id ? { id: which.id } : {}),
        ...(which.stale
          ? {
              OR: [
                { lastFetchedAt: null },
                { lastFetchedAt: { lt: new Date(now.getTime() - STALE_MS) } },
              ],
            }
          : {}),
      },
      select: { id: true, url: true },
    }),
  );
  if (!feeds.length) return 0;
  const { tz } = await accountZone(db, accountId);
  await Promise.all(
    feeds.map(async (f) => {
      try {
        await store(db, accountId, f.id, await read(f.url, tz, fetcher, now), now);
      } catch (e) {
        await asAccount(db, accountId, (tx) =>
          tx.calendarFeed.updateMany({
            where: { id: f.id, accountId },
            data: { lastFetchedAt: now, lastError: readError(e) },
          }),
        );
      }
    }),
  );
  return feeds.length;
}

export async function renameFeed(
  db: Db,
  accountId: string,
  id: string,
  name: string,
): Promise<boolean> {
  const clean = name.trim().slice(0, 60);
  if (!clean) return false;
  const r = await asAccount(db, accountId, (tx) =>
    tx.calendarFeed.updateMany({ where: { id, accountId }, data: { name: clean } }),
  );
  return r.count > 0;
}

/** Removes the feed and its events. */
export async function removeFeed(db: Db, accountId: string, id: string): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    await tx.fixedEvent.deleteMany({ where: { accountId, feedId: id } });
    return (await tx.calendarFeed.deleteMany({ where: { id, accountId } })).count > 0;
  });
}

// The week as the planner page shows it.

export interface WeekEvent {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  busy: boolean;
  feed?: string;
}

export interface WeekDay extends Omit<DayView, "windows" | "events"> {
  windows: (Window & { startsAt: string; endsAt: string; busyMin: number })[];
  events: WeekEvent[];
}

export interface PlannerState {
  tz: string;
  /** False while the zone is the server's, not one the account chose. */
  tzSet: boolean;
  today: string;
  start: string;
  days: WeekDay[];
  template: Window[][];
  feeds: FeedView[];
}

/** Everything the planner page shows, for the week holding `day` (default: this week). */
export async function plannerState(
  db: Db,
  accountId: string,
  day?: string,
  now = new Date(),
): Promise<PlannerState> {
  const { tz, set } = await accountZone(db, accountId);
  const today = dayIn(now, tz);
  const start = mondayOf(day && isDay(day) ? day : today);
  const end = addDays(start, 7);
  const [template, exceptions, events, feeds] = await Promise.all([
    getTemplate(db, accountId),
    asAccount(db, accountId, (tx) =>
      tx.availabilityDay.findMany({
        where: { accountId, day: { gte: dayAtUtc(start), lt: dayAtUtc(end) } },
      }),
    ),
    asAccount(db, accountId, (tx) =>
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
    ),
    listFeeds(db, accountId),
  ]);
  const days = resolveWeek({
    start,
    tz,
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
  return {
    tz,
    tzSet: set,
    today,
    start,
    template,
    feeds,
    days: days.map((d) => ({
      ...d,
      windows: d.windows.map((w) => ({
        startMin: w.startMin,
        endMin: w.endMin,
        kind: w.kind,
        busyMin: w.busyMin,
        startsAt: w.startsAt.toISOString(),
        endsAt: w.endsAt.toISOString(),
      })),
      events: d.events.map((e) => ({
        id: e.id,
        title: e.title,
        startsAt: e.startsAt.toISOString(),
        endsAt: e.endsAt.toISOString(),
        allDay: e.allDay,
        busy: e.busy,
        ...(e.feed ? { feed: e.feed } : {}),
      })),
    })),
  };
}
