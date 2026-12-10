// Questline Link (5.3): Minecraft players linked to accounts. An account makes a one-time code on
// /settings; the player types `/ql link <code>` on a server running the mod, and the server posts the
// code with the player's UUID using its MINECRAFT_SERVER token. From then on that server's token acts
// for that account, for that player only: quest progress, /ql answers, advancements. A link belongs
// to one server; the account can remove it on /settings, the server replaces it when the player links
// again.
import { randomInt } from "node:crypto";
import { z } from "zod";
import { asAccount, scoped, type Db } from "@questline/db";
import { hashToken } from "./usage";

/** A code is good for ten minutes, once. */
export const CODE_TTL_MS = 10 * 60_000;
/** No 0/O or 1/I/L, so it reads and types well in game. 31^8 codes. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
/** At most this many codes waiting at once per account; older unused ones are dropped. */
const MAX_OPEN_CODES = 3;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A Minecraft player: their UUID (lower case, dashed) and name. */
export const playerInput = z
  .object({
    uuid: z
      .string()
      .transform((s) => s.toLowerCase())
      .pipe(z.string().regex(UUID)),
    name: z.string().min(1).max(32),
  })
  .strict();

export const linkInput = z
  .object({
    code: z
      .string()
      .transform((s) => s.trim().toUpperCase())
      .pipe(z.string().length(CODE_LENGTH)),
    player: playerInput,
  })
  .strict();
export type LinkInput = z.infer<typeof linkInput>;

export function makeCode(rand: (n: number) => number = randomInt): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[rand(ALPHABET.length)];
  return code;
}

/** A fresh code for the account. It is returned once; only its hash is kept. */
export async function createLinkCode(db: Db, accountId: string, now = new Date()) {
  const code = makeCode();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await asAccount(db, accountId, async (tx) => {
    const open = await tx.linkCode.findMany({
      where: { accountId, usedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, expiresAt: true },
    });
    const drop = open.filter((c, i) => c.expiresAt <= now || i >= MAX_OPEN_CODES - 1);
    if (drop.length) await tx.linkCode.deleteMany({ where: { id: { in: drop.map((c) => c.id) } } });
    await tx.linkCode.create({ data: { accountId, codeHash: hashToken(code), expiresAt } });
  });
  return { code, expiresAt: expiresAt.toISOString() };
}

export type LinkView = { id: string; playerName: string; playerUuid: string; createdAt: string };

export async function listLinks(db: Db, accountId: string): Promise<LinkView[]> {
  const rows = await asAccount(db, accountId, (tx) =>
    tx.minecraftLink.findMany({
      where: { accountId },
      orderBy: { createdAt: "asc" },
      select: { id: true, playerName: true, playerUuid: true, createdAt: true },
    }),
  );
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

export async function unlink(db: Db, accountId: string, id: string): Promise<boolean> {
  const { count } = await asAccount(db, accountId, (tx) =>
    tx.minecraftLink.deleteMany({ where: { id, accountId } }),
  );
  return count === 1;
}

/**
 * Redeems a code typed in game on the server behind `deviceId`. False when the code is unknown, used
 * or expired. The player's earlier link on this server, to any account, is replaced.
 */
export async function redeemLinkCode(
  db: Db,
  deviceId: string,
  input: LinkInput,
  now = new Date(),
): Promise<boolean> {
  const linkHash = hashToken(input.code);
  return scoped(db, { linkHash, deviceId }, async (tx) => {
    const code = await tx.linkCode.findUnique({ where: { codeHash: linkHash } });
    if (!code || code.usedAt || code.expiresAt <= now) return false;
    const { count } = await tx.linkCode.updateMany({
      where: { codeHash: linkHash, usedAt: null },
      data: { usedAt: now },
    });
    if (count !== 1) return false;
    await tx.minecraftLink.deleteMany({ where: { deviceId, playerUuid: input.player.uuid } });
    await tx.minecraftLink.create({
      data: {
        accountId: code.accountId,
        deviceId,
        playerUuid: input.player.uuid,
        playerName: input.player.name,
      },
    });
    return true;
  });
}

/** The accounts the players are linked to on this server, by UUID. Unlinked players are left out. */
export async function linkedAccounts(
  db: Db,
  deviceId: string,
  uuids: string[],
): Promise<Map<string, string>> {
  if (!uuids.length) return new Map();
  const rows = await scoped(db, { deviceId }, (tx) =>
    tx.minecraftLink.findMany({
      where: { deviceId, playerUuid: { in: [...new Set(uuids)] } },
      select: { playerUuid: true, accountId: true },
    }),
  );
  return new Map(rows.map((r) => [r.playerUuid, r.accountId]));
}

export async function linkedAccount(db: Db, deviceId: string, uuid: string) {
  return (await linkedAccounts(db, deviceId, [uuid])).get(uuid) ?? null;
}
