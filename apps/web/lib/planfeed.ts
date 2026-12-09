// The private ICS feed of the plan (3.2). A calendar app cannot sign in, so the link carries a secret
// token. Only its hash is stored: the link is shown once, when made, and making a new one revokes the old.
import { randomBytes } from "node:crypto";
import { asAccount, scoped, type Db } from "@questline/db";
import { planToIcs } from "@questline/planner";
import { hashToken } from "./usage";

/** The feed covers a week back to eight weeks ahead, like the calendars it sits beside. */
export const FEED_PAST_DAYS = 7;
export const FEED_AHEAD_DAYS = 56;

export const feedPath = (token: string) => `/api/plan/feed/${token}.ics`;

/** Makes (or replaces) the account's link and returns the token, which is not kept. */
export async function rotatePlanFeed(db: Db, accountId: string): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  const tokenHash = hashToken(token);
  await asAccount(db, accountId, (tx) =>
    tx.planFeed.upsert({
      where: { accountId },
      create: { accountId, tokenHash },
      update: { tokenHash, createdAt: new Date() },
    }),
  );
  return token;
}

export async function planFeedStatus(db: Db, accountId: string) {
  const row = await asAccount(db, accountId, (tx) =>
    tx.planFeed.findUnique({ where: { accountId } }),
  );
  return { enabled: !!row, createdAt: row?.createdAt.toISOString() ?? null };
}

export async function removePlanFeed(db: Db, accountId: string): Promise<void> {
  await asAccount(db, accountId, (tx) => tx.planFeed.deleteMany({ where: { accountId } }));
}

/** The calendar text for a token, or null when the token is unknown. */
export async function planFeedFor(db: Db, token: string, now = new Date()): Promise<string | null> {
  const tokenHash = hashToken(token);
  const feed = await scoped(db, { tokenHash }, (tx) =>
    tx.planFeed.findUnique({ where: { tokenHash } }),
  );
  if (!feed) return null;
  const from = new Date(now.getTime() - FEED_PAST_DAYS * 86_400_000);
  const to = new Date(now.getTime() + FEED_AHEAD_DAYS * 86_400_000);
  const blocks = await asAccount(db, feed.accountId, (tx) =>
    tx.block.findMany({
      where: { dayPlan: { accountId: feed.accountId }, startsAt: { gte: from, lt: to } },
      orderBy: { startsAt: "asc" },
    }),
  );
  return planToIcs(blocks, now);
}
