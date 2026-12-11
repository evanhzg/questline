// The AI's daily digest (7.1). Once a day, at the first look after 08:00 in the owner's time zone, it
// counts the changes the AI applied on its own (L2 and L3) in the 24 hours before 08:00 that are still in
// force, and when there is any, records one notice and sends it like a block notice (in-app, Web Push,
// ntfy). It opens the "Done by the AI" panel on Quests, where each change has its Undo. A quiet day
// sends nothing. The notice's key is the date, so a restart or a second runner cannot send it twice.
import { DIGEST_AT_MIN, digestText, type Digest } from "@questline/planner/autonomy";
import type { DueNotice, NotifySettings } from "@questline/planner/notify";
import { atMinute, dayIn, wallClock } from "@questline/planner/time";

export interface DigestDeps {
  zone(): Promise<string>;
  digest(from: Date, to: Date): Promise<Digest>;
  /** Records the notice; false when the day's digest already exists. */
  record(n: DueNotice): Promise<boolean>;
  settings(): Promise<NotifySettings>;
  send(settings: NotifySettings, n: DueNotice): Promise<void>;
  log?: (msg: string) => void;
}

export interface DigestState {
  doneFor: string | null;
}

/** The digest's notice key: one a day. Notice.blockId has no foreign key; it is the unique key here. */
export const digestKey = (day: string) => `digest:${day}`;

export async function digestTick(
  deps: DigestDeps,
  state: DigestState,
  now: Date,
): Promise<DueNotice | null> {
  const tz = await deps.zone();
  const day = dayIn(now, tz);
  const w = wallClock(now, tz);
  if (state.doneFor === day || w.hour * 60 + w.minute < DIGEST_AT_MIN) return null;
  const to = atMinute(day, DIGEST_AT_MIN, tz);
  const from = new Date(to.getTime() - 24 * 3_600_000);
  const text = digestText(await deps.digest(from, to));
  state.doneFor = day;
  if (!text) {
    deps.log?.(`AI digest for ${day}: nothing changed on its own`);
    return null;
  }
  const n: DueNotice = { blockId: digestKey(day), kind: "digest", dueAt: to, ...text };
  if (!(await deps.record(n))) return null;
  deps.log?.(`AI digest for ${day}: ${text.title}`);
  await deps.send(await deps.settings(), n);
  return n;
}
