// Block notifications (3.5). Every few seconds the worker looks at the blocks starting soon and sends
// each notice that is due, once: the notice is recorded first (its unique key per block and kind), so
// a second runner or a restart cannot send it twice. Channels: in-app (the row itself, read by the
// pages), Web Push and ntfy. A channel that fails is logged and does not stop the others.
import {
  END_WINDOW_MS,
  dueNotices,
  readNotify,
  type DueNotice,
  type NoticeBlock,
  type NotifySettings,
} from "@questline/planner/notify";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface NotifyDeps {
  settings(): Promise<NotifySettings>;
  zone(): Promise<string>;
  /** Blocks that end after `from` and start before `to`. */
  blocks(from: Date, to: Date): Promise<NoticeBlock[]>;
  /** `blockId|kind` of the notices already recorded for these blocks. */
  sent(blockIds: string[]): Promise<Set<string>>;
  /** Records the notice; false when it already exists. */
  record(n: DueNotice): Promise<boolean>;
  subscriptions(): Promise<PushTarget[]>;
  sendPush?(to: PushTarget, n: DueNotice): Promise<void>;
  /** Removes a subscription the push service says is gone. */
  dropSubscription?(endpoint: string): Promise<void>;
  sendNtfy?(cfg: NonNullable<NotifySettings["ntfy"]>, n: DueNotice): Promise<void>;
  log?: (msg: string) => void;
}

/** Looks this far ahead for blocks: the longest heads-up is 15 minutes. */
const AHEAD_MS = 16 * 60_000;

/** Sends what is due now. Returns the notices recorded. */
export async function notifyTick(deps: NotifyDeps, now: Date): Promise<DueNotice[]> {
  // From an hour back, so a block that just ended can still ask how it went.
  const blocks = await deps.blocks(
    new Date(now.getTime() - END_WINDOW_MS),
    new Date(now.getTime() + AHEAD_MS),
  );
  if (!blocks.length) return [];
  const settings = await deps.settings();
  const due = dueNotices(
    blocks,
    now,
    settings,
    await deps.zone(),
    await deps.sent(blocks.map((b) => b.id)),
  );
  const done: DueNotice[] = [];
  for (const n of due) {
    if (!(await deps.record(n))) continue;
    done.push(n);
    deps.log?.(`notice ${n.kind} for block ${n.blockId}: ${n.title}`);
    await sendNotice(deps, settings, n);
  }
  return done;
}

/** Sends a recorded notice through Web Push and ntfy, as the settings allow. */
export async function sendNotice(deps: NotifyDeps, settings: NotifySettings, n: DueNotice) {
  await Promise.all([
    settings.push && deps.sendPush ? pushAll(deps, n) : undefined,
    settings.ntfy && deps.sendNtfy
      ? deps.sendNtfy(settings.ntfy, n).catch((e) => deps.log?.(`ntfy failed: ${msg(e)}`))
      : undefined,
  ]);
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function pushAll(deps: NotifyDeps, n: DueNotice): Promise<void> {
  for (const to of await deps.subscriptions()) {
    try {
      await deps.sendPush!(to, n);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await deps.dropSubscription?.(to.endpoint);
      else deps.log?.(`push failed: ${msg(e)}`);
    }
  }
}

export { readNotify };
