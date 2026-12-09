// Reading an ICS feed (RFC 5545): every occurrence of every event between two instants.
// Repeats, moved and cancelled occurrences, and excluded dates come from ical.js; times are turned into
// instants with the runtime's own zone rules (Intl), and the feed's VTIMEZONE only when the zone has no
// IANA name.
import ICAL from "ical.js";
import { fromWallClock, isTimeZone } from "./time";

export interface CalendarEvent {
  /** The event's UID, and for a repeat the occurrence it stands for. Unique within a feed. */
  uid: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  /** A date, not a time: kept at UTC midnight, `endsAt` exclusive. */
  allDay: boolean;
  /** False when the calendar marks the time free (TRANSP:TRANSPARENT). */
  busy: boolean;
}

export interface ParsedCalendar {
  /** The calendar's own name (X-WR-CALNAME), when it has one. */
  name: string | null;
  events: CalendarEvent[];
  /** True when a limit stopped the reading early. */
  truncated: boolean;
}

export interface ParseOptions {
  from: Date;
  to: Date;
  /** For floating times, which belong to no zone: the account's. */
  tz: string;
}

export class CalendarError extends Error {}

/** Limits, so a hostile or huge feed cannot hold the server. */
export const MAX_EVENTS = 5000;
/** About a second of work: a daily repeat since 2000 takes some 10,000 steps to reach today. */
const MAX_STEPS = 50_000;
const MAX_TITLE = 200;

/** Windows names that Outlook and Exchange write as TZID, for the zones friends are likely in. */
const WINDOWS_ZONES: Record<string, string> = {
  "Romance Standard Time": "Europe/Paris",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kyiv",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Morocco Standard Time": "Africa/Casablanca",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Atlantic Standard Time": "America/Halifax",
  "E. South America Standard Time": "America/Sao_Paulo",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland",
  "Coordinated Universal Time": "UTC",
  UTC: "UTC",
};

/** An IANA zone for a TZID: itself, a known Windows name, or the IANA tail of a path-style id. */
export function ianaZone(tzid: string): string | null {
  const id = tzid.trim().replace(/^"|"$/g, "");
  if (WINDOWS_ZONES[id]) return WINDOWS_ZONES[id]!;
  if (isTimeZone(id)) return id;
  // "/mozilla.org/20050126_1/Europe/Paris", "/softwarestudio.org/Olson_20011030_5/America/New_York"
  const parts = id.split("/").filter(Boolean);
  for (let n = Math.min(3, parts.length); n >= 2; n--) {
    const tail = parts.slice(-n).join("/");
    if (isTimeZone(tail)) return tail;
  }
  return null;
}

const tzidOf = (comp: ICAL.Component, name: string): string | null => {
  const p = comp.getFirstProperty(name);
  const v = p?.getParameter("tzid");
  return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? null) : null;
};

/** The instant an ICAL.Time stands for. */
function instant(t: ICAL.Time, tzid: string | null, floating: string): Date {
  if (t.isDate) return new Date(Date.UTC(t.year, t.month - 1, t.day));
  const w = {
    year: t.year,
    month: t.month,
    day: t.day,
    hour: t.hour,
    minute: t.minute,
    second: t.second,
  };
  if (t.zone === ICAL.Timezone.utcTimezone || t.zone?.tzid === "UTC") {
    return new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second));
  }
  const zone = tzid ? ianaZone(tzid) : null;
  if (zone) return fromWallClock(w, zone);
  // A zone only the feed defines: ical.js reads its VTIMEZONE.
  if (tzid && t.zone && t.zone !== ICAL.Timezone.localTimezone) return t.toJSDate();
  return fromWallClock(w, floating);
}

const text = (comp: ICAL.Component, name: string): string | null => {
  const v = comp.getFirstPropertyValue(name);
  return typeof v === "string" ? v : null;
};

function calendarOf(raw: string): ICAL.Component {
  let parsed: unknown;
  try {
    parsed = ICAL.parse(raw);
  } catch {
    throw new CalendarError("This is not an iCalendar file.");
  }
  // One top-level component parses to one jCal array, several to a list of them.
  const list = (Array.isArray(parsed) && Array.isArray(parsed[0]) ? parsed : [parsed]) as unknown[];
  for (const jcal of list) {
    if (!Array.isArray(jcal)) continue;
    const comp = new ICAL.Component(jcal as unknown as ICAL.Component["jCal"]);
    if (comp.name === "vcalendar") return comp;
  }
  throw new CalendarError("This is not an iCalendar file.");
}

/** Every occurrence between `from` and `to` of the calendar's events. */
export function parseCalendar(raw: string, opts: ParseOptions): ParsedCalendar {
  const cal = calendarOf(raw);
  const from = opts.from.getTime();
  const to = opts.to.getTime();
  const events: CalendarEvent[] = [];
  let truncated = false;
  let steps = 0;

  // Zones defined in the feed, for TZIDs with no IANA name. The service is global, but this function
  // runs start to end without yielding, so no other reading sees them; they are removed at the end.
  const added: string[] = [];
  for (const z of cal.getAllSubcomponents("vtimezone")) {
    const id = text(z, "tzid");
    if (id && !ICAL.TimezoneService.has(id)) {
      ICAL.TimezoneService.register(z);
      added.push(id);
    }
  }

  const seen = new Set<string>();
  const push = (e: CalendarEvent) => {
    if (e.endsAt.getTime() <= from || e.startsAt.getTime() >= to) return true;
    if (events.length >= MAX_EVENTS) {
      truncated = true;
      return false;
    }
    // Some feeds reuse a UID for separate events; each stored occurrence needs its own key.
    let uid = e.uid;
    for (let n = 2; seen.has(uid); n++) uid = `${e.uid}#${n}`;
    seen.add(uid);
    events.push({ ...e, uid });
    return true;
  };

  const describe = (
    item: ICAL.Event,
    uid: string,
    start: ICAL.Time,
    end: ICAL.Time,
  ): CalendarEvent => {
    const c = item.component;
    const startTz = tzidOf(c, "dtstart");
    const startsAt = instant(start, startTz, opts.tz);
    let endsAt = instant(end, tzidOf(c, "dtend") ?? startTz, opts.tz);
    // A date event with no end lasts its day; a timed one with no end is a point in time.
    if (endsAt.getTime() < startsAt.getTime()) endsAt = startsAt;
    if (start.isDate && endsAt.getTime() === startsAt.getTime()) {
      endsAt = new Date(startsAt.getTime() + 86_400_000);
    }
    const title = (item.summary || "").trim().slice(0, MAX_TITLE) || "Busy";
    return {
      uid,
      title,
      startsAt,
      endsAt,
      allDay: start.isDate,
      busy: (text(c, "transp") ?? "").toUpperCase() !== "TRANSPARENT",
    };
  };

  const cancelled = (c: ICAL.Component) => (text(c, "status") ?? "").toUpperCase() === "CANCELLED";

  try {
    const vevents = cal.getAllSubcomponents("vevent");
    const masters = new Map<string, ICAL.Event>();
    const moved: ICAL.Component[] = [];
    for (const c of vevents) {
      if (c.hasProperty("recurrence-id")) moved.push(c);
      else if (text(c, "uid") && !masters.has(text(c, "uid")!))
        masters.set(text(c, "uid")!, new ICAL.Event(c));
      else masters.set(`${text(c, "uid") ?? "no-uid"}#${masters.size}`, new ICAL.Event(c));
    }
    for (const c of moved) {
      const master = masters.get(text(c, "uid") ?? "");
      if (master?.isRecurring()) master.relateException(c);
      // A moved occurrence whose series is not in the feed stands on its own.
      else masters.set(`${text(c, "uid") ?? "no-uid"}#${masters.size}`, new ICAL.Event(c));
    }

    series: for (const [key, event] of masters) {
      if (cancelled(event.component)) continue;
      const uid = event.uid || key;
      if (!event.isRecurring()) {
        if (++steps > MAX_STEPS) {
          truncated = true;
          break;
        }
        const id = event.isRecurrenceException() ? `${uid}/${event.recurrenceId.toString()}` : uid;
        if (!push(describe(event, id, event.startDate, event.endDate))) break;
        continue;
      }
      const it = event.iterator();
      // Occurrences well before the window are passed over cheaply: no zone maths, unless one was moved.
      const span = Math.max(0, event.duration.toSeconds() * 1000) + 2 * 86_400_000;
      const hasMoved = Object.keys(event.exceptions).length > 0;
      for (let next = it.next(); next; next = it.next()) {
        if (++steps > MAX_STEPS) {
          truncated = true;
          break series;
        }
        const naive = Date.UTC(
          next.year,
          next.month - 1,
          next.day,
          next.hour,
          next.minute,
          next.second,
        );
        if (naive + span < from && !hasMoved) continue;
        const d = event.getOccurrenceDetails(next);
        if (cancelled(d.item.component)) continue;
        const e = describe(d.item, `${uid}/${d.recurrenceId.toString()}`, d.startDate, d.endDate);
        // Occurrences come in order of their original time; a moved one may land later, so allow a day.
        if (instant(next, tzidOf(event.component, "dtstart"), opts.tz).getTime() > to + 86_400_000)
          break;
        if (!push(e)) break series;
      }
    }
  } finally {
    for (const id of added) ICAL.TimezoneService.remove(id);
  }

  events.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return { name: text(cal, "x-wr-calname")?.trim().slice(0, MAX_TITLE) || null, events, truncated };
}
