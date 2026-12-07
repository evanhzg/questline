import { createHash } from "node:crypto";
import { decideLogin } from "@questline/auth";
import { scoped, type Db } from "@questline/db";

/** The account for a verified Steam ID, created if the rules allow it. Null means no entry. */
export async function signInAccount(
  db: Db,
  input: { steamId: string; ownerSteamId?: string; inviteCode?: string },
): Promise<string | null> {
  const { steamId, ownerSteamId, inviteCode } = input;
  const inviteHash = inviteCode ? createHash("sha256").update(inviteCode).digest("hex") : undefined;

  return scoped(db, { steamId, inviteHash }, async (tx) => {
    const existing = await tx.account.findUnique({ where: { steamId } });
    const invite = inviteHash
      ? await tx.invite.findFirst({
          where: { codeHash: inviteHash, usedAt: null, expiresAt: { gt: new Date() } },
        })
      : null;

    const decision = decideLogin({
      steamId,
      ownerSteamId,
      accountExists: !!existing,
      inviteValid: !!invite,
    });
    if (decision === "deny") return null;
    if (existing) return existing.id;

    if (decision === "create-from-invite" && invite) {
      await tx.invite.update({ where: { id: invite.id }, data: { usedAt: new Date() } });
    }
    const created = await tx.account.create({
      data: {
        steamId,
        displayName: `Player ${steamId.slice(-4)}`,
        isOwner: decision === "create-owner",
      },
    });
    return created.id;
  });
}
