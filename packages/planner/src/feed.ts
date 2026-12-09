// Writing the plan as an ICS calendar (RFC 5545). Times are UTC, so no VTIMEZONE is needed.

export interface FeedBlock {
  id: string;
  startsAt: Date;
  endsAt: Date;
  /** What the block is: a game, "Remote job", "Dinner"... */
  kind: string;
  goal?: string | null;
  successCriterion?: string | null;
  status?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function icsStamp(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

export function icsEscape(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Folds a line at 75 octets, continuing with a space, never inside a multi-byte character. */
export function icsFold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) {
      out.push(cur);
      cur = "";
      size = 0;
      limit = 74; // the leading space counts
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** The plan as one calendar. Skipped blocks are left out;. */
export function planToIcs(blocks: FeedBlock[], now: Date, name = "Questline plan"): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Questline//Plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const b of blocks) {
    if (b.status === "SKIPPED") continue;
    const desc = [b.goal, b.successCriterion && `Done when: ${b.successCriterion}`]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${b.id}@questline`,
      `DTSTAMP:${icsStamp(now)}`,
      `DTSTART:${icsStamp(b.startsAt)}`,
      `DTEND:${icsStamp(b.endsAt)}`,
      `SUMMARY:${icsEscape(b.kind)}`,
    );
    if (desc) lines.push(`DESCRIPTION:${icsEscape(desc)}`);
    lines.push("TRANSP:OPAQUE", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}
