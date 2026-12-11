// Friends (7.7). Who your friends are, what you share with each of them, and what they share with you.
//
// The database decides who sees what (migration 0029):
// - A friendship is read by its two members only. Friends' names and last-seen time come from
//   friend_accounts(), which gives nothing else of their accounts.
// - A share goes only to a friend. A friend reads a share card (the figures of a shared item) only while
//   it is shared with them and they are friends. Cards are written by their owner's own session, from
//   their own progress: a friend never reads anyone's raw progress.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { asAccount, type Db } from "@questline/db";
import { getSettings, loadDays, accountZone } from "@questline/planner/store";
import { playOf } from "@questline/planner/settings";
import { dayIn } from "@questline/planner/time";
import { GAMES, gameLabel, gameSummaries, type GameSummary } from "./game-summaries";

type Tx = Parameters<Parameters<typeof asAccount>[2]>[0];

export const LINK_DAYS = 7;
export const MAX_OPEN_LINKS = 5;
/** Without a live connection to ask (plain `next dev`), seen this recently counts as online. */
export const ONLINE_MS = 3 * 60_000;

export class FriendError extends Error {}

const hash = (code: string) => createHash("sha256").update(code).digest("hex");

/** A scope as Share stores it: your availability, one game, or one quest you treat as a goal. */
export const scopeInput = z.union([
  z.literal("availability"),
  z.string().regex(/^game:[a-z0-9_-]{1,40}$/),
  z.string().regex(/^goal:[A-Za-z0-9_-]{1,40}$/),
]);
export type Scope = z.infer<typeof scopeInput>;

// ---------- Presence ----------

/** The live server (server.ts) keeps who has Questline open; route handlers ask it here. */
type Presence = { online(accountId: string): boolean };
const presence = () => (globalThis as unknown as { __qlPresence?: Presence }).__qlPresence;

export function isOnline(id: string, lastSeenAt: Date | null, now = Date.now()) {
  // Null: they hide it, or have not been on since 7.7.
  if (!lastSeenAt) return false;
  const live = presence();
  return live ? live.online(id) : now - lastSeenAt.getTime() < ONLINE_MS;
}

// ---------- Friends ----------

export interface FriendRow {
  id: string;
  displayName: string;
  lastSeenAt: Date | null;
  status: "friends" | "blocked";
  blockedByMe: boolean;
  via: string;
  since: Date;
  handle: string;
  avatarUrl: string | null;
}

export const friendRows = (tx: Tx) =>
  tx.$queryRaw<FriendRow[]>`SELECT * FROM friend_accounts() ORDER BY "displayName"`;

/** Ids of the account's friends (not those it blocked). */
export async function friendIds(db: Db, accountId: string): Promise<string[]> {
  const rows = await asAccount(db, accountId, friendRows);
  return rows.filter((r) => r.status === "friends").map((r) => r.id);
}

export interface SharedCard {
  scope: string;
  /** game:<key> -> the game's label; goal:<id> -> the quest's title; availability -> "Free time". */
  label: string;
  data: unknown;
  sharedAt: string;
  updatedAt: string;
}

export interface FriendView {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeen: string | null;
  since: string;
  via: string;
  /** Scopes you share with them. */
  yourShares: string[];
  /** What they share with you, newest share first. */
  theirCards: SharedCard[];
}

export interface FriendsView {
  friends: FriendView[];
  blocked: { id: string; name: string }[];
  /** What you can share: your availability, each game, and your open quests. */
  shareable: { scope: string; label: string }[];
  openLinks: number;
}

const cardLabel = (scope: string, data: unknown) =>
  scope === "availability"
    ? "Free time"
    : scope.startsWith("game:")
      ? gameLabel(scope.slice(5))
      : ((data as { title?: string } | null)?.title ?? "A goal");

export async function loadFriends(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<FriendsView> {
  return asAccount(db, accountId, async (tx) => {
    const rows = await friendRows(tx);
    const friends = rows.filter((r) => r.status === "friends");
    const ids = friends.map((f) => f.id);
    const [out, inbound, cards, goals, openLinks, me] = await Promise.all([
      tx.share.findMany({ where: { ownerId: accountId, friendId: { in: ids } } }),
      tx.share.findMany({ where: { friendId: accountId, ownerId: { in: ids } } }),
      // Row-level security returns only the cards shared with this account, from its friends.
      tx.shareCard.findMany({ where: { accountId: { in: ids } } }),
      tx.task.findMany({
        where: { accountId, status: { in: ["TODO", "DOING"] }, parentId: null },
        orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
        select: { id: true, title: true },
        take: 30,
      }),
      tx.friendLink.count({
        where: { issuerId: accountId, usedAt: null, expiresAt: { gt: now } },
      }),
      tx.account.findUnique({ where: { id: accountId }, select: { prefs: true } }),
    ]);
    const hidden = new Set(
      ((me?.prefs as { hiddenGames?: string[] } | null)?.hiddenGames ?? []) as string[],
    );
    return {
      friends: friends.map((f) => ({
        id: f.id,
        name: f.displayName,
        handle: f.handle,
        avatarUrl: f.avatarUrl,
        online: isOnline(f.id, f.lastSeenAt, now.getTime()),
        lastSeen: f.lastSeenAt?.toISOString() ?? null,
        since: f.since.toISOString(),
        via: f.via,
        yourShares: out.filter((s) => s.friendId === f.id).map((s) => s.scope),
        theirCards: inbound
          .filter((s) => s.ownerId === f.id)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .flatMap((s) => {
            const c = cards.find((c) => c.accountId === f.id && c.scope === s.scope);
            return c
              ? [
                  {
                    scope: s.scope,
                    label: cardLabel(s.scope, c.data),
                    data: c.data,
                    sharedAt: s.createdAt.toISOString(),
                    updatedAt: c.updatedAt.toISOString(),
                  },
                ]
              : [];
          }),
      })),
      blocked: rows.filter((r) => r.blockedByMe).map((r) => ({ id: r.id, name: r.displayName })),
      shareable: [
        { scope: "availability", label: "Free time" },
        ...GAMES.filter((g) => !hidden.has(g.key)).map((g) => ({
          scope: `game:${g.key}`,
          label: g.label,
        })),
        ...goals.map((t) => ({ scope: `goal:${t.id}`, label: t.title })),
      ],
      openLinks,
    };
  });
}

// ---------- Friend links ----------

/** A friend link's code, shown once; only its hash is kept. */
export async function createFriendLink(db: Db, accountId: string, now = new Date()) {
  return asAccount(db, accountId, async (tx) => {
    const open = await tx.friendLink.count({
      where: { issuerId: accountId, usedAt: null, expiresAt: { gt: now } },
    });
    if (open >= MAX_OPEN_LINKS)
      throw new FriendError(
        `You already have ${open} open friend links. Wait for them to be used.`,
      );
    const code = randomBytes(18).toString("base64url");
    const expiresAt = new Date(now.getTime() + LINK_DAYS * 24 * 3_600_000);
    await tx.friendLink.create({ data: { issuerId: accountId, codeHash: hash(code), expiresAt } });
    return { code, expiresAt };
  });
}

/** Uses a friend link: the account becomes its issuer's friend. Returns the issuer. */
export async function redeemFriendLink(db: Db, accountId: string, code: string): Promise<string> {
  const [row] = await asAccount(
    db,
    accountId,
    (tx) => tx.$queryRaw<{ r: string }[]>`SELECT redeem_friend_link(${hash(code)}) AS r`,
  );
  const r = row?.r;
  if (!r || r === "invalid")
    throw new FriendError("This friend link was used already, or it expired. Ask for a new one.");
  if (r === "own") throw new FriendError("This is your own friend link: send it to a friend.");
  if (r === "blocked") throw new FriendError("You cannot become friends through this link.");
  return r;
}

// ---------- Remove and block ----------

const pairOf = (x: string, y: string) => (x < y ? { aId: x, bId: y } : { aId: y, bId: x });

async function dropShares(tx: Tx, me: string, other: string) {
  await tx.share.deleteMany({ where: { ownerId: me, friendId: other } });
  await tx.share.deleteMany({ where: { ownerId: other, friendId: me } });
}

/** Ends a friendship: both stop sharing with each other. False when they were not friends. */
export async function removeFriend(db: Db, me: string, friendId: string): Promise<boolean> {
  const done = await asAccount(db, me, async (tx) => {
    await dropShares(tx, me, friendId);
    const { count } = await tx.friendship.deleteMany({
      where: { ...pairOf(me, friendId), status: "friends" },
    });
    return count === 1;
  });
  // Cards no one is shown any more go now; the other's go at their next refresh, unread meanwhile.
  await refreshCards(db, me);
  return done;
}

/** Blocks a friend: the friendship ends, they no longer see you, and no link can join you again. */
export async function blockFriend(db: Db, me: string, friendId: string): Promise<boolean> {
  const done = await asAccount(db, me, async (tx) => {
    await dropShares(tx, me, friendId);
    const { count } = await tx.friendship.updateMany({
      where: { ...pairOf(me, friendId), status: "friends" },
      data: { status: "blocked", blockedBy: me },
    });
    return count === 1;
  });
  await refreshCards(db, me);
  return done;
}

/** Lifts your block. You are not friends again until one of you sends a friend link. */
export async function unblock(db: Db, me: string, otherId: string): Promise<boolean> {
  return asAccount(db, me, async (tx) => {
    const { count } = await tx.friendship.deleteMany({
      where: { ...pairOf(me, otherId), status: "blocked", blockedBy: me },
    });
    return count === 1;
  });
}

// ---------- Sharing ----------

/** Shares one item with one friend, or stops. The card's figures are written at once. */
export async function setShare(
  db: Db,
  me: string,
  friendId: string,
  scope: Scope,
  on: boolean,
  now = new Date(),
): Promise<void> {
  await asAccount(db, me, async (tx) => {
    if (!on) {
      await tx.share.deleteMany({ where: { ownerId: me, friendId, scope } });
      return;
    }
    if (scope.startsWith("goal:")) {
      const task = await tx.task.findFirst({ where: { id: scope.slice(5), accountId: me } });
      if (!task) throw new FriendError("That quest is not yours.");
    } else if (scope.startsWith("game:") && !GAMES.some((g) => g.key === scope.slice(5))) {
      throw new FriendError("No such game.");
    }
    try {
      await tx.share.upsert({
        where: { ownerId_friendId_scope: { ownerId: me, friendId, scope } },
        create: { ownerId: me, friendId, scope },
        update: {},
      });
    } catch (e) {
      // The database refuses a share to anyone who is not a friend.
      if (String(e).includes("row-level security"))
        throw new FriendError("You can only share with a friend.");
      throw e;
    }
  });
  await refreshCards(db, me, now);
}

// ---------- Share cards ----------

export interface AvailabilityCard {
  /** Right now: inside your play hours with nothing painted, or not. */
  now: "free" | "busy";
  /** When that changes, if today. */
  until: string | null;
  /** The next free windows, today and tomorrow. */
  windows: { startsAt: string; endsAt: string }[];
}

export async function availabilityCard(
  db: Db,
  accountId: string,
  now = new Date(),
): Promise<AvailabilityCard> {
  const { tz } = await accountZone(db, accountId);
  const today = dayIn(now, tz);
  const days = await asAccount(db, accountId, async (tx) => {
    const settings = await getSettings(tx, accountId);
    return loadDays(tx, accountId, today, tz, playOf(settings));
  });
  const t = now.getTime();
  const all = days
    .slice(0, 2)
    .flatMap((d) => d.windows)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const free = all.filter((w) => w.kind === "free" && w.endsAt.getTime() > t && w.busyMin === 0);
  const current = free.find((w) => w.startsAt.getTime() <= t);
  const next = all.find((w) => w.startsAt.getTime() > t);
  return {
    now: current ? "free" : "busy",
    until: current
      ? current.endsAt.toISOString()
      : (free[0]?.startsAt.toISOString() ?? next?.startsAt.toISOString() ?? null),
    windows: free.slice(0, 4).map((w) => ({
      startsAt: w.startsAt.toISOString(),
      endsAt: w.endsAt.toISOString(),
    })),
  };
}

export interface GoalCard {
  title: string;
  status: string;
  gameKey: string | null;
  dueAt: string | null;
  subtasks: number;
  subtasksDone: number;
}

export type GameCard = GameSummary;

/**
 * Rewrites the account's cards for every item it shares with someone, and drops the cards of items it
 * no longer shares. Run by the account's own session (asAccount), from its own data.
 */
export async function refreshCards(db: Db, accountId: string, now = new Date()) {
  const scopes = [
    ...new Set(
      (
        await asAccount(db, accountId, (tx) =>
          tx.share.findMany({ where: { ownerId: accountId }, select: { scope: true } }),
        )
      ).map((s) => s.scope),
    ),
  ];
  const cards: { scope: string; data: unknown }[] = [];
  if (scopes.includes("availability"))
    cards.push({ scope: "availability", data: await availabilityCard(db, accountId, now) });
  const games = scopes.filter((s) => s.startsWith("game:")).map((s) => s.slice(5));
  if (games.length)
    for (const g of await gameSummaries(db, accountId, games))
      cards.push({ scope: `game:${g.gameKey}`, data: g });
  const goalIds = scopes.filter((s) => s.startsWith("goal:")).map((s) => s.slice(5));
  await asAccount(db, accountId, async (tx) => {
    if (goalIds.length) {
      const tasks = await tx.task.findMany({
        where: { accountId, id: { in: goalIds } },
        include: { subtasks: { select: { status: true } } },
      });
      for (const t of tasks)
        cards.push({
          scope: `goal:${t.id}`,
          data: {
            title: t.title,
            status: t.status,
            gameKey: t.gameKey,
            dueAt: t.dueAt?.toISOString() ?? null,
            subtasks: t.subtasks.length,
            subtasksDone: t.subtasks.filter((s) => s.status === "DONE").length,
          } satisfies GoalCard,
        });
    }
    await tx.shareCard.deleteMany({
      where: { accountId, scope: { notIn: cards.map((c) => c.scope) } },
    });
    for (const c of cards)
      await tx.shareCard.upsert({
        where: { accountId_scope: { accountId, scope: c.scope } },
        create: { accountId, scope: c.scope, data: c.data as object },
        update: { data: c.data as object },
      });
  });
}

// ---------- Across the app ----------

/** Friends who share this item with you, with their card: a game page's "Friends" row. */
export async function friendCardsFor(db: Db, me: string, scope: string) {
  return asAccount(db, me, async (tx) => {
    const rows = (await friendRows(tx)).filter((r) => r.status === "friends");
    if (!rows.length) return [];
    const cards = await tx.shareCard.findMany({
      where: { scope, accountId: { in: rows.map((r) => r.id) } },
    });
    return cards.map((c) => {
      const f = rows.find((r) => r.id === c.accountId)!;
      return {
        id: f.id,
        name: f.displayName,
        handle: f.handle,
        avatarUrl: f.avatarUrl,
        online: isOnline(f.id, f.lastSeenAt),
        data: c.data as unknown,
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  });
}

/** Home's friends strip: who is on now, and what friends shared since you last looked. */
export async function friendsGlance(db: Db, me: string, seenAt: string) {
  return asAccount(db, me, async (tx) => {
    const rows = (await friendRows(tx)).filter((r) => r.status === "friends");
    const since = seenAt ? new Date(seenAt) : new Date(0);
    const fresh = rows.length
      ? await tx.share.findMany({
          where: { friendId: me, ownerId: { in: rows.map((r) => r.id) }, createdAt: { gt: since } },
          orderBy: { createdAt: "desc" },
          take: 5,
        })
      : [];
    const cards = fresh.length
      ? await tx.shareCard.findMany({
          where: { accountId: { in: fresh.map((s) => s.ownerId) } },
          select: { accountId: true, scope: true, data: true },
        })
      : [];
    const name = (id: string) => rows.find((r) => r.id === id)!.displayName;
    return {
      friends: rows.length,
      online: rows
        .filter((r) => isOnline(r.id, r.lastSeenAt))
        .map((r) => ({ id: r.id, name: r.displayName, avatarUrl: r.avatarUrl })),
      news: fresh.map((s) => ({
        friend: name(s.ownerId),
        what: cardLabel(
          s.scope,
          cards.find((c) => c.accountId === s.ownerId && c.scope === s.scope)?.data ?? null,
        ),
        at: s.createdAt.toISOString(),
      })),
    };
  });
}
