import { randomBytes } from "node:crypto";
import { asAccount, type Db, type DeviceKind } from "@questline/db";
import { hashToken } from "./usage";

export class AccountError extends Error {}

export interface DeviceView {
  id: string;
  kind: DeviceKind;
  label: string | null;
  /** ISO time, or null when it never connected. */
  lastSeen: string | null;
  createdAt: string;
}

export const LABEL_MAX = 60;

const view = (d: {
  id: string;
  kind: DeviceKind;
  label: string | null;
  lastSeen: Date | null;
  createdAt: Date;
}): DeviceView => ({
  id: d.id,
  kind: d.kind,
  label: d.label,
  lastSeen: d.lastSeen?.toISOString() ?? null,
  createdAt: d.createdAt.toISOString(),
});

/** The devices that can post to the account. Never their tokens. */
export async function listDevices(db: Db, accountId: string): Promise<DeviceView[]> {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.device.findMany({ where: { accountId }, orderBy: { createdAt: "asc" } }),
  );
  return rows.map(view);
}

/** A new device token (a desktop agent, or a Minecraft server's save watcher). It is returned once; only its hash is stored. */
export const TOKEN_KINDS = ["DESKTOP_AGENT", "MINECRAFT_SERVER"] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

export async function createDevice(
  db: Db,
  accountId: string,
  label: string,
  kind: TokenKind = "DESKTOP_AGENT",
): Promise<{ device: DeviceView; token: string }> {
  const name = label.trim();
  if (!name || name.length > LABEL_MAX)
    throw new AccountError(`A device needs a name of 1 to ${LABEL_MAX} characters.`);
  const token = `qld_${randomBytes(32).toString("base64url")}`;
  const d = await asAccount(db, accountId, (tx) =>
    tx.device.create({
      data: { accountId, kind, label: name, tokenHash: hashToken(token) },
    }),
  );
  return { device: view(d), token };
}

/** Revokes a device: its token stops working. What it already posted stays, no longer tied to it. */
export async function revokeDevice(db: Db, accountId: string, id: string): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const d = await tx.device.findFirst({ where: { id, accountId }, select: { id: true } });
    if (!d) return false;
    await tx.event.updateMany({ where: { accountId, deviceId: id }, data: { deviceId: null } });
    await tx.reading.updateMany({ where: { accountId, deviceId: id }, data: { deviceId: null } });
    await tx.device.delete({ where: { id } });
    return true;
  });
}

/**
 * Everything the account holds, as one JSON document (4.5). Left out because they are secrets, not
 * data: device and feed token hashes, the stored AI key, push subscription keys and the addresses of
 * subscribed calendars (a secret iCal address is a password).
 */
export async function exportAccount(db: Db, accountId: string, now = new Date()) {
  return asAccount(db, accountId, async (tx) => {
    const by = { where: { accountId } };
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    const { aiKeyEncrypted: _key, ...mine } = account;
    const [
      devices,
      progress,
      events,
      readings,
      tasks,
      comments,
      revisions,
      proposals,
      aiRuns,
      usageReadings,
      playSessions,
      metrics,
      availabilityRules,
      availabilityDays,
      calendars,
      fixedEvents,
      dayPlans,
      pushSubscriptions,
      notices,
      sharesOut,
      sharesIn,
      minecraftLinks,
      minecraftSituations,
      recipeExports,
      structureUploads,
      ghostRequests,
      friendships,
      friendLinks,
      shareCards,
      cs2Link,
      cs2Matches,
      cs2Demos,
    ] = await Promise.all([
      tx.device.findMany(by),
      tx.progress.findMany(by),
      tx.event.findMany(by),
      tx.reading.findMany(by),
      tx.task.findMany({ ...by, include: { rules: true } }),
      tx.comment.findMany(by),
      tx.revision.findMany(by),
      tx.proposal.findMany(by),
      tx.aiRun.findMany(by),
      tx.usageReading.findMany(by),
      tx.playSession.findMany(by),
      tx.metricSnapshot.findMany(by),
      tx.availabilityRule.findMany(by),
      tx.availabilityDay.findMany(by),
      tx.calendarFeed.findMany(by),
      tx.fixedEvent.findMany(by),
      tx.dayPlan.findMany({ ...by, include: { blocks: true } }),
      tx.pushSubscription.findMany(by),
      tx.notice.findMany(by),
      tx.share.findMany({ where: { ownerId: accountId } }),
      tx.share.findMany({ where: { friendId: accountId } }),
      tx.minecraftLink.findMany(by),
      tx.minecraftSituation.findMany(by),
      // The parts' recipes are the server's game data, not yours: only what was received and when.
      tx.recipeExport.findMany({ ...by, omit: { data: true } }),
      // The builds you sent in 3D (5.11): what and when; the blocks are game data, published for all.
      tx.structureUpload.findMany({ ...by, omit: { content: true } }),
      // Ghosts asked for from the website (5.16), not delivered yet.
      tx.ghostRequest.findMany(by),
      // 7.7: your friendships (the friend's id only), your friend links without their codes, and the
      // figures you show friends.
      tx.friendship.findMany({ where: { OR: [{ aId: accountId }, { bId: accountId }] } }),
      tx.friendLink.findMany({ where: { issuerId: accountId }, omit: { codeHash: true } }),
      tx.shareCard.findMany(by),
      tx.cs2Link.findUnique({ where: { accountId } }),
      tx.cs2Match.findMany(by),
      // 6.2: the round events read from your demos (the demos themselves stay on your PC).
      tx.cs2Demo.findMany(by),
    ]);
    return {
      exportedAt: now.toISOString(),
      about:
        "Everything Questline holds for your account. Secrets (tokens, keys, calendar addresses) are left out.",
      account: mine,
      devices: devices.map(({ tokenHash: _h, ...d }) => d),
      progress,
      events,
      readings,
      tasks,
      comments,
      revisions,
      proposals,
      aiRuns,
      usageReadings,
      playSessions,
      metrics,
      availabilityRules,
      availabilityDays,
      calendars: calendars.map(({ url: _u, ...c }) => c),
      fixedEvents,
      dayPlans,
      pushSubscriptions: pushSubscriptions.map(({ endpoint: _e, p256dh: _p, auth: _a, ...s }) => s),
      notices,
      sharesOut,
      sharesIn,
      minecraftLinks,
      minecraftSituations,
      recipeExports,
      structureUploads,
      ghostRequests,
      friendships,
      friendLinks,
      shareCards,
      cs2Link,
      cs2Matches,
      cs2Demos,
    };
  });
}

/**
 * Deletes the account and everything it holds (4.5), after its display name is typed back exactly.
 * One transaction: all of it or none. False when no such account.
 */
export async function deleteAccount(db: Db, accountId: string, confirm: string): Promise<boolean> {
  return asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUnique({
      where: { id: accountId },
      select: { displayName: true },
    });
    if (!a) return false;
    if (confirm.trim() !== a.displayName)
      throw new AccountError("Type your display name exactly to delete.");
    const by = { where: { accountId } };
    // Children before parents: comments and revisions point at tasks and runs; blocks go with their
    // day plans, then tasks; events and readings point at devices.
    await tx.comment.deleteMany(by);
    await tx.revision.deleteMany(by);
    await tx.proposal.deleteMany(by);
    await tx.notice.deleteMany(by);
    await tx.dayPlan.deleteMany(by);
    await tx.task.deleteMany(by);
    await tx.aiRun.deleteMany(by);
    await tx.fixedEvent.deleteMany(by);
    await tx.calendarFeed.deleteMany(by);
    await tx.availabilityRule.deleteMany(by);
    await tx.availabilityDay.deleteMany(by);
    await tx.event.deleteMany(by);
    await tx.reading.deleteMany(by);
    // Links made by this account's players, then this account's servers (friends' links on them go too).
    await tx.minecraftLink.deleteMany(by);
    await tx.minecraftSituation.deleteMany(by);
    await tx.recipeExport.deleteMany(by);
    await tx.structureUpload.deleteMany(by);
    await tx.ghostRequest.deleteMany(by);
    await tx.linkCode.deleteMany(by);
    await tx.device.deleteMany(by);
    await tx.progress.deleteMany(by);
    await tx.playSession.deleteMany(by);
    await tx.metricSnapshot.deleteMany(by);
    await tx.usageReading.deleteMany(by);
    await tx.planFeed.deleteMany(by);
    await tx.pushSubscription.deleteMany(by);
    await tx.share.deleteMany({ where: { OR: [{ ownerId: accountId }, { friendId: accountId }] } });
    await tx.invite.deleteMany({ where: { issuerId: accountId } });
    const { count } = await tx.account.deleteMany({ where: { id: accountId } });
    if (count !== 1) throw new AccountError("The account could not be deleted.");
    return true;
  });
}

export interface AccountView {
  displayName: string;
  devices: DeviceView[];
}

export async function loadAccount(db: Db, accountId: string): Promise<AccountView> {
  const [a, devices] = await Promise.all([
    asAccount(db, accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
    ),
    listDevices(db, accountId),
  ]);
  return { displayName: a.displayName, devices };
}
