import { describe, expect, it } from "vitest";
import { CalendarError, ianaZone, parseCalendar } from "./ics";

const PARIS = "Europe/Paris";
const crlf = (lines: string[]) => lines.join("\r\n") + "\r\n";

/** As Google writes a secret iCal address: a VTIMEZONE, then the events. */
const GOOGLE = crlf([
  "BEGIN:VCALENDAR",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "VERSION:2.0",
  "CALSCALE:GREGORIAN",
  "X-WR-CALNAME:Work",
  "X-WR-TIMEZONE:Europe/Paris",
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Paris",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
  // Weekly stand-up, Mondays and Thursdays 09:30 to 10:00, with one date skipped and one moved.
  "BEGIN:VEVENT",
  "DTSTART;TZID=Europe/Paris:20261130T093000",
  "DTEND;TZID=Europe/Paris:20261130T100000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,TH",
  "EXDATE;TZID=Europe/Paris:20261217T093000",
  "UID:standup@google.com",
  "SUMMARY:Stand-up",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART;TZID=Europe/Paris:20261214T140000",
  "DTEND;TZID=Europe/Paris:20261214T143000",
  "RECURRENCE-ID;TZID=Europe/Paris:20261214T093000",
  "UID:standup@google.com",
  "SUMMARY:Stand-up (moved)",
  "END:VEVENT",
  // An all-day holiday over two days.
  "BEGIN:VEVENT",
  "DTSTART;VALUE=DATE:20261224",
  "DTEND;VALUE=DATE:20261226",
  "UID:xmas@google.com",
  "SUMMARY:Christmas",
  "TRANSP:TRANSPARENT",
  "END:VEVENT",
  // A reminder marked free.
  "BEGIN:VEVENT",
  "DTSTART:20261215T170000Z",
  "DTEND:20261215T173000Z",
  "UID:remind@google.com",
  "SUMMARY:Call mum",
  "TRANSP:TRANSPARENT",
  "END:VEVENT",
  // Cancelled: not imported.
  "BEGIN:VEVENT",
  "DTSTART:20261216T170000Z",
  "DTEND:20261216T180000Z",
  "UID:gone@google.com",
  "STATUS:CANCELLED",
  "SUMMARY:Cancelled",
  "END:VEVENT",
  // No title, as in a free/busy-only share.
  "BEGIN:VEVENT",
  "DTSTART:20261216T190000Z",
  "DTEND:20261216T200000Z",
  "UID:busy@google.com",
  "END:VEVENT",
  "END:VCALENDAR",
]);

const window = {
  from: new Date("2026-12-14T00:00:00Z"),
  to: new Date("2026-12-28T00:00:00Z"),
  tz: PARIS,
};

describe("reading a feed", () => {
  const cal = parseCalendar(GOOGLE, window);
  const byTitle = (t: string) => cal.events.filter((e) => e.title === t);

  it("names the calendar", () => {
    expect(cal.name).toBe("Work");
    expect(cal.truncated).toBe(false);
  });

  it("expands repeats in the window, skipping excluded dates and moving moved ones", () => {
    const standups = byTitle("Stand-up").map((e) => e.startsAt.toISOString());
    // 14th moved, 17th excluded: the 21st and 24th remain (09:30 Paris is 08:30 UTC in winter).
    expect(standups).toEqual(["2026-12-21T08:30:00.000Z", "2026-12-24T08:30:00.000Z"]);
    const [moved] = byTitle("Stand-up (moved)");
    expect(moved?.startsAt.toISOString()).toBe("2026-12-14T13:00:00.000Z");
    expect(moved?.endsAt.toISOString()).toBe("2026-12-14T13:30:00.000Z");
    expect(moved?.uid).toBe("standup@google.com/2026-12-14T09:30:00");
  });

  it("keeps all-day events as dates at UTC midnight", () => {
    const [xmas] = byTitle("Christmas");
    expect(xmas).toMatchObject({ allDay: true, busy: false });
    expect(xmas?.startsAt.toISOString()).toBe("2026-12-24T00:00:00.000Z");
    expect(xmas?.endsAt.toISOString()).toBe("2026-12-26T00:00:00.000Z");
  });

  it("marks free events, drops cancelled ones, and names untitled ones Busy", () => {
    expect(byTitle("Call mum")[0]?.busy).toBe(false);
    expect(byTitle("Cancelled")).toEqual([]);
    expect(byTitle("Busy")[0]?.busy).toBe(true);
  });

  it("gives every occurrence its own key", () => {
    const uids = cal.events.map((e) => e.uid);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it("reads only the window", () => {
    const short = parseCalendar(GOOGLE, { ...window, to: new Date("2026-12-15T00:00:00Z") });
    expect(short.events.map((e) => e.title)).toEqual(["Stand-up (moved)"]);
  });
});

describe("zones", () => {
  const one = (dtstart: string, dtend: string) =>
    parseCalendar(
      crlf([
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:x",
        dtstart,
        dtend,
        "SUMMARY:x",
        "END:VEVENT",
        "END:VCALENDAR",
      ]),
      window,
    ).events[0]!;

  it("reads an IANA zone without its VTIMEZONE", () => {
    const e = one(
      "DTSTART;TZID=America/New_York:20261214T120000",
      "DTEND;TZID=America/New_York:20261214T130000",
    );
    expect(e.startsAt.toISOString()).toBe("2026-12-14T17:00:00.000Z");
  });

  it("reads Outlook's Windows zone names", () => {
    expect(ianaZone("Romance Standard Time")).toBe(PARIS);
    const e = one(
      "DTSTART;TZID=Romance Standard Time:20261214T200000",
      "DTEND;TZID=Romance Standard Time:20261214T210000",
    );
    expect(e.startsAt.toISOString()).toBe("2026-12-14T19:00:00.000Z");
  });

  it("reads path-style zone names", () => {
    expect(ianaZone("/mozilla.org/20050126_1/Europe/Paris")).toBe(PARIS);
    expect(ianaZone("Nowhere/Special")).toBeNull();
  });

  it("puts floating times in the account's zone", () => {
    const e = one("DTSTART:20261214T200000", "DTEND:20261214T210000");
    expect(e.startsAt.toISOString()).toBe("2026-12-14T19:00:00.000Z");
  });

  it("falls back to the feed's own VTIMEZONE for a zone with no IANA name", () => {
    const e = parseCalendar(
      crlf([
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VTIMEZONE",
        "TZID:Custom Plus Three",
        "BEGIN:STANDARD",
        "TZOFFSETFROM:+0300",
        "TZOFFSETTO:+0300",
        "DTSTART:19700101T000000",
        "END:STANDARD",
        "END:VTIMEZONE",
        "BEGIN:VEVENT",
        "UID:y",
        "DTSTART;TZID=Custom Plus Three:20261214T120000",
        "DTEND;TZID=Custom Plus Three:20261214T130000",
        "SUMMARY:y",
        "END:VEVENT",
        "END:VCALENDAR",
      ]),
      window,
    ).events[0]!;
    expect(e.startsAt.toISOString()).toBe("2026-12-14T09:00:00.000Z");
  });
});

describe("bad and large feeds", () => {
  it("refuses what is not a calendar", () => {
    expect(() => parseCalendar("<html>Sign in</html>", window)).toThrow(CalendarError);
    expect(() => parseCalendar("BEGIN:VCARD\r\nEND:VCARD\r\n", window)).toThrow(CalendarError);
  });

  it("stops a repeat that never ends, and an old daily one still reaches the window", () => {
    const cal = parseCalendar(
      crlf([
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:daily",
        "DTSTART:20000101T120000Z",
        "DTEND:20000101T121500Z",
        "RRULE:FREQ=DAILY",
        "SUMMARY:Pills",
        "END:VEVENT",
        "END:VCALENDAR",
      ]),
      window,
    );
    expect(cal.events).toHaveLength(14);
    expect(cal.truncated).toBe(false);
  });

  it("gives events that share a UID their own keys", () => {
    const ev = (start: string) => [
      "BEGIN:VEVENT",
      "UID:same",
      `DTSTART:${start}`,
      "DTEND:20261220T100000Z",
      "END:VEVENT",
    ];
    const cal = parseCalendar(
      crlf([
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        ...ev("20261220T090000Z"),
        ...ev("20261220T093000Z"),
        "END:VCALENDAR",
      ]),
      window,
    );
    expect(cal.events.map((e) => e.uid).sort()).toEqual(["same", "same#2"]);
  });
});
