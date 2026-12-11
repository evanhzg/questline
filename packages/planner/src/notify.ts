// Block notifications (3.5): the settings, and which notices are due. Pure: the runner sends them
// and records each one, and a recorded notice is never sent again.

export interface NotifySettings {
  /** Minutes before a block for the heads-up; 0: no heads-up, only the start. */
  leadMin: number;
  /** Web Push to the devices subscribed on /settings. */
  push: boolean;
  /** In-app toasts on any open Questline page. */
  inApp: boolean;
  /** ntfy: the server and topic, or null. The topic is a secret: anyone who knows it can read it. */
  ntfy: { server: string; topic: string } | null;
}

export const DEFAULT_NOTIFY: NotifySettings = { leadMin: 5, push: true, inApp: true, ntfy: null };
export const LEAD_CHOICES = [0, 5, 10, 15] as const;

export class NotifyError extends Error {}

const TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

/** Checks a full set of settings; throws NotifyError with a reason the page can show. */
export function checkNotify(s: NotifySettings): NotifySettings {
  if (!Number.isInteger(s.leadMin) || s.leadMin < 0 || s.leadMin > 15)
    throw new NotifyError("The heads-up is 0 to 15 minutes before a block.");
  if (typeof s.push !== "boolean" || typeof s.inApp !== "boolean")
    throw new NotifyError("Push and in-app are on or off.");
  let ntfy: NotifySettings["ntfy"] = null;
  if (s.ntfy) {
    let url: URL;
    try {
      url = new URL(s.ntfy.server);
    } catch {
      throw new NotifyError("The ntfy server is an address, like https://ntfy.sh.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:")
      throw new NotifyError("The ntfy server starts with https://.");
    if (!TOPIC.test(s.ntfy.topic))
      throw new NotifyError("The ntfy topic is letters, digits, - and _, up to 64.");
    ntfy = { server: url.origin, topic: s.ntfy.topic };
  }
  return { leadMin: s.leadMin, push: s.push, inApp: s.inApp, ntfy };
}

/** Stored settings over the defaults, field by field. */
export function readNotify(raw: unknown): NotifySettings {
  const out: NotifySettings = { ...DEFAULT_NOTIFY };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_NOTIFY) as (keyof NotifySettings)[]) {
    if (!(key in o)) continue;
    try {
      Object.assign(out, checkNotify({ ...out, [key]: o[key] } as NotifySettings));
    } catch {
      // Keep the default for this field.
    }
  }
  return out;
}

export interface NoticeBlock {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  /** The task's title, or null for a block with no task (work, a break): those are not announced. */
  title: string | null;
  goal: string | null;
  /** The block's check-in question (3.6). */
  checkIn?: string | null;
  /** Set once the check-in was answered. */
  checkedAt?: Date | null;
}

/** A block's heads-up, start and check-in, and the AI's daily digest (7.1, no block). */
export type NoticeKind = "lead" | "start" | "end" | "digest";

/** Where a notice opens. */
export const noticeHref = (kind: string) =>
  kind === "end" ? "/planner" : kind === "digest" ? "/todo#ai-changes" : "/now";

/** How long after a block ends its check-in notice is still sent. */
export const END_WINDOW_MS = 60 * 60_000;

export interface DueNotice {
  blockId: string;
  kind: NoticeKind;
  dueAt: Date;
  title: string;
  body: string;
}

const hhmm = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);

/** What the notice says: the heads-up names the time, the start gives the goal. */
export function noticeText(
  b: NoticeBlock,
  kind: NoticeKind,
  tz: string,
): { title: string; body: string } {
  const what = b.title ?? "Your block";
  const goal = b.goal && b.goal !== b.title ? b.goal : null;
  if (kind === "end")
    return { title: `How did ${what} go?`, body: b.checkIn || "Tell Questline how it went." };
  if (kind === "lead")
    return {
      title: `${what} at ${hhmm(b.startsAt, tz)}`,
      body: goal ? `Goal: ${goal}` : "Starting soon.",
    };
  return { title: `Now: ${what}`, body: goal ? `Goal: ${goal}` : `Until ${hhmm(b.endsAt, tz)}.` };
}

/**
 * The notices that should have gone out by `now` and have not. A notice is due from its time until the
 * block ends, so a runner that was down briefly catches up, and one down all evening does not flood
 * you with blocks that are over (a finished block asks for its check-in for an hour). A start that is due makes its own heads-up pointless, so that is skipped.
 * `sent` holds `blockId|kind` for what was already recorded.
 */
export function dueNotices(
  blocks: NoticeBlock[],
  now: Date,
  s: NotifySettings,
  tz: string,
  sent: ReadonlySet<string>,
): DueNotice[] {
  const out: DueNotice[] = [];
  for (const b of blocks) {
    if (b.title === null || (b.status !== "PLANNED" && b.status !== "ACTIVE")) continue;
    if (now >= b.endsAt) {
      // The check-in (3.6): once, when the block ends, unless it was answered or is long over.
      if (
        !b.checkedAt &&
        now.getTime() - b.endsAt.getTime() < END_WINDOW_MS &&
        !sent.has(`${b.id}|end`)
      )
        out.push({ blockId: b.id, kind: "end", dueAt: b.endsAt, ...noticeText(b, "end", tz) });
      continue;
    }
    const startDue = now >= b.startsAt;
    if (startDue && !sent.has(`${b.id}|start`)) {
      out.push({ blockId: b.id, kind: "start", dueAt: b.startsAt, ...noticeText(b, "start", tz) });
    }
    if (s.leadMin > 0 && !startDue) {
      const at = new Date(b.startsAt.getTime() - s.leadMin * 60_000);
      if (now >= at && !sent.has(`${b.id}|lead`))
        out.push({ blockId: b.id, kind: "lead", dueAt: at, ...noticeText(b, "lead", tz) });
    }
  }
  return out.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}
