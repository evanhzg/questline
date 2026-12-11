import { createHash, randomBytes } from "node:crypto";
import { asAccount, type Db } from "@questline/db";

/** An invite (7.5): one person, 7 days. Any member can make one (owner's choice, 2026-12-11). */
export const INVITE_DAYS = 7;
/** Open invites one member may hold at once. */
export const MAX_OPEN_INVITES = 5;

export class InviteError extends Error {}

/** Makes an invite and returns its code, shown once; only a hash is kept. */
export async function createInvite(db: Db, accountId: string, now = new Date()) {
  return asAccount(db, accountId, async (tx) => {
    const open = await tx.invite.count({
      where: { issuerId: accountId, usedAt: null, expiresAt: { gt: now } },
    });
    if (open >= MAX_OPEN_INVITES)
      throw new InviteError(
        `You already have ${open} open invites. Wait for them to be used or expire.`,
      );
    const code = randomBytes(18).toString("base64url");
    const expiresAt = new Date(now.getTime() + INVITE_DAYS * 24 * 3_600_000);
    await tx.invite.create({
      data: {
        issuerId: accountId,
        codeHash: createHash("sha256").update(code).digest("hex"),
        expiresAt,
      },
    });
    return { code, expiresAt };
  });
}

/** This member's invites: open, used or expired, newest first. Never the codes. */
export const listInvites = (db: Db, accountId: string) =>
  asAccount(db, accountId, (tx) =>
    tx.invite.findMany({
      where: { issuerId: accountId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, createdAt: true, expiresAt: true, usedAt: true },
    }),
  );
