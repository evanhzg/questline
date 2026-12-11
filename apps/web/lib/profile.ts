// Profiles and renaming (7.8). A member's display name (Steam's until they type one), their @handle
// (the profile's address, /u/<handle>), and their Steam picture.
//
// Every member can open a profile (owner's choice): the name, picture, handle and when they joined,
// through member_profile(). A friend also sees what the member shares with them, through
// friend_accounts() and share cards (7.7). Nothing else of the account, and nothing across a block.
import { asAccount, type Db } from "@questline/db";
import { friendRows, isOnline } from "./friends";

export const NAME_MAX = 32;
export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
/** Handles that would read as the site speaking, or clash with its pages. */
const RESERVED = new Set([
  "admin",
  "owner",
  "questline",
  "support",
  "settings",
  "friends",
  "profile",
  "system",
  "steam",
  "help",
  "root",
  "api",
  "me",
]);

export class ProfileError extends Error {}

// ---------- Steam ----------

/** Only Steam's own image hosts, over https: a picture from anywhere else is ignored. */
export function steamAvatar(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)steamstatic\.com$/.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

const cdata = (xml: string, tag: string) =>
  new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</${tag}>`).exec(xml);

/** The name and picture from Steam's public profile XML (steamcommunity.com/profiles/<id>?xml=1). */
export function parseSteamProfile(xml: string): { name: string | null; avatarUrl: string | null } {
  const n = cdata(xml, "steamID");
  const a = cdata(xml, "avatarFull");
  const name = cleanName(n?.[1] ?? n?.[2] ?? "");
  return { name: name || null, avatarUrl: steamAvatar((a?.[1] ?? a?.[2] ?? "").trim()) };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Reads the member's public Steam profile and keeps its name and picture. The display name follows
 * Steam's until the member types their own. Quiet on failure: Steam may be slow or the profile gone.
 */
export async function syncSteamProfile(
  db: Db,
  accountId: string,
  steamId: string,
  fetcher: Fetch = fetch,
): Promise<boolean> {
  if (!/^\d{17}$/.test(steamId)) return false;
  let xml: string;
  try {
    const res = await fetcher(`https://steamcommunity.com/profiles/${steamId}/?xml=1`, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!res.ok) return false;
    xml = (await res.text()).slice(0, 200_000);
  } catch {
    return false;
  }
  const { name, avatarUrl } = parseSteamProfile(xml);
  if (!name && !avatarUrl) return false;
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { nameSetAt: true },
    });
    await tx.account.update({
      where: { id: accountId },
      data: {
        steamName: name,
        avatarUrl,
        ...(name && !a.nameSetAt && { displayName: name }),
      },
    });
  });
  return true;
}

// ---------- Renaming ----------

/** A display name as typed: no control characters, spaces joined, 1 to 32 characters. */
export function cleanName(raw: string): string {
  return raw
    .replace(/[\p{C}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);
}

export function checkHandle(raw: string): string {
  const h = raw.trim().replace(/^@/, "").toLowerCase();
  if (!HANDLE_RE.test(h))
    throw new ProfileError("A handle is 3 to 20 letters, digits or _, like evan_92.");
  if (RESERVED.has(h)) throw new ProfileError("That handle is reserved.");
  return h;
}

export interface Rename {
  displayName?: string;
  /** Back to the Steam name, followed from then on. */
  useSteamName?: boolean;
  handle?: string;
}

export async function rename(db: Db, accountId: string, change: Rename, now = new Date()) {
  return asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { steamName: true, handle: true },
    });
    const data: Record<string, unknown> = {};
    if (change.useSteamName) {
      if (!a.steamName) throw new ProfileError("Questline has not read your Steam name yet.");
      Object.assign(data, { displayName: a.steamName, nameSetAt: null });
    } else if (change.displayName !== undefined) {
      const name = cleanName(change.displayName);
      if (!name) throw new ProfileError(`A name is 1 to ${NAME_MAX} characters.`);
      Object.assign(data, { displayName: name, nameSetAt: now });
    }
    if (change.handle !== undefined) {
      const h = checkHandle(change.handle);
      // Row-level security hides other accounts: the unique index is what says it is taken.
      if (h !== a.handle) Object.assign(data, { handle: h, handleSetAt: now });
    }
    if (!Object.keys(data).length) return;
    try {
      await tx.account.update({ where: { id: accountId }, data });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002")
        throw new ProfileError("That handle is taken.");
      throw e;
    }
  });
}

// ---------- Profiles ----------

export interface Identity {
  id: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
}

export interface MyProfile extends Identity {
  steamName: string | null;
  followsSteam: boolean;
  memberSince: string;
}

export async function loadMyProfile(db: Db, accountId: string): Promise<MyProfile> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: {
        id: true,
        displayName: true,
        handle: true,
        avatarUrl: true,
        steamName: true,
        nameSetAt: true,
        createdAt: true,
      },
    }),
  );
  return {
    id: a.id,
    displayName: a.displayName,
    handle: a.handle,
    avatarUrl: a.avatarUrl,
    steamName: a.steamName,
    followsSteam: !a.nameSetAt,
    memberSince: a.createdAt.toISOString(),
  };
}

export interface ProfileCard {
  scope: string;
  data: unknown;
}

export type ProfileView =
  | {
      kind: "mine";
      me: MyProfile;
      /** Each friend, and exactly the cards they see of you. */
      previews: { id: string; name: string; handle: string; cards: ProfileCard[] }[];
    }
  | {
      kind: "friend";
      friend: Identity & { online: boolean; since: string };
      /** What they share with you. */
      cards: ProfileCard[];
    }
  | {
      /** Any other member: name, handle, picture and when they joined, nothing they track. */
      kind: "member";
      member: Identity & { memberSince: string };
    };

/** The profile at /u/<handle>, as this account may see it; null when it may not. */
export async function profileView(db: Db, me: string, handle: string): Promise<ProfileView | null> {
  const mine = await loadMyProfile(db, me);
  return asAccount(db, me, async (tx) => {
    const friends = (await friendRows(tx)).filter((r) => r.status === "friends");
    if (handle.toLowerCase() === mine.handle) {
      const [shares, cards] = await Promise.all([
        tx.share.findMany({ where: { ownerId: me } }),
        tx.shareCard.findMany({ where: { accountId: me } }),
      ]);
      return {
        kind: "mine",
        me: mine,
        previews: friends.map((f) => ({
          id: f.id,
          name: f.displayName,
          handle: f.handle,
          cards: shares
            .filter((s) => s.friendId === f.id)
            .flatMap((s) => {
              const c = cards.find((c) => c.scope === s.scope);
              return c ? [{ scope: c.scope, data: c.data as unknown }] : [];
            }),
        })),
      };
    }
    const f = friends.find((r) => r.handle === handle.toLowerCase());
    if (!f) {
      // Profiles are open to every member; member_profile() gives nothing else of the account, and
      // nothing across a block.
      const [m] = await tx.$queryRaw<(Identity & { createdAt: Date })[]>`
        SELECT * FROM member_profile(${handle})`;
      if (!m) return null;
      return {
        kind: "member",
        member: {
          id: m.id,
          displayName: m.displayName,
          handle: m.handle,
          avatarUrl: m.avatarUrl,
          memberSince: m.createdAt.toISOString(),
        },
      };
    }
    // Row-level security returns only the cards this friend shares with this account.
    const cards = await tx.shareCard.findMany({ where: { accountId: f.id } });
    return {
      kind: "friend",
      friend: {
        id: f.id,
        displayName: f.displayName,
        handle: f.handle,
        avatarUrl: f.avatarUrl,
        online: isOnline(f.id, f.lastSeenAt),
        since: f.since.toISOString(),
      },
      cards: cards.map((c) => ({ scope: c.scope, data: c.data as unknown })),
    };
  });
}
