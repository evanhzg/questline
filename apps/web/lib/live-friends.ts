// The live server's part in friends (7.7), wired in server.ts: presence, and keeping share cards fresh.
import { asAccount } from "@questline/db";
import type { EventName, EventPayload } from "@questline/realtime";
import { db } from "./db";
import { friendIds, refreshCards } from "./friends";

type Publish = <E extends EventName>(accountId: string, event: E, payload: EventPayload<E>) => void;

/** Tells each friend's screens that this account's state changed; they refetch what they may see. */
export async function tellFriends(publish: Publish, accountId: string) {
  for (const f of await friendIds(db(), accountId))
    publish(f, "friends.changed", { friendId: accountId });
}

/** An account's first screen opened or its last closed: note when, and tell its friends. */
export async function presenceChanged(publish: Publish, accountId: string) {
  await asAccount(db(), accountId, (tx) =>
    tx.account.update({ where: { id: accountId }, data: { lastSeenAt: new Date() } }),
  );
  await tellFriends(publish, accountId);
}

/** Events after which an account's shared figures may have moved. */
const MOVES: ReadonlySet<string> = new Set([
  "task.changed",
  "progress.changed",
  "plan.changed",
  "availability.changed",
  "situation.changed",
]);
export const CARD_DELAY_MS = 30_000;
const pending = new Map<string, NodeJS.Timeout>();

/**
 * After a change on an account, rewrites its share cards once things settle (at most every 30 s), then
 * tells its friends. Only accounts that share something have cards to write.
 */
export function cardsAfter(publish: Publish, accountId: string, event: string) {
  if (!MOVES.has(event) || pending.has(accountId)) return;
  pending.set(
    accountId,
    setTimeout(() => {
      pending.delete(accountId);
      void refreshCards(db(), accountId)
        .then(() => tellFriends(publish, accountId))
        .catch((e) => console.error("share cards:", e));
    }, CARD_DELAY_MS).unref(),
  );
}
