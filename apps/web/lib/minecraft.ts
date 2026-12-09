// Quest progress the save watcher reports (5.2): the quests a Minecraft team completed, posted with a
// device token. They are marked done on the token's account, next to the ones marked by hand. The
// watcher only ever marks quests done; it never undoes one, since a hand mark may be ahead of the game.
import { z } from "zod";
import { asAccount, findDevice, type Db } from "@questline/db";
import { currentPack, GAME_KEY, questOf, ref } from "@questline/minecraft";
import { hashToken } from "./usage";

export const MAX_REPORTED = 20_000;

export const progressInput = z
  .object({
    /** The team's id, for the log; the token already says whose it is. */
    team: z.string().max(64),
    done: z.array(z.string().regex(/^[0-9A-Fa-f]{16}$/)).max(MAX_REPORTED),
  })
  .strict();
export type ProgressInput = z.infer<typeof progressInput>;

/** The Minecraft server or desktop agent behind a device token, or null. */
export async function minecraftDevice(db: Db, authorization: string | null) {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  if (!match) return null;
  const device = await findDevice(db, hashToken(match[1]!));
  if (!device || (device.kind !== "MINECRAFT_SERVER" && device.kind !== "DESKTOP_AGENT"))
    return null;
  await asAccount(db, device.accountId, (tx) =>
    tx.device.update({ where: { id: device.id }, data: { lastSeen: new Date() } }),
  );
  return { id: device.id, accountId: device.accountId };
}

export type ProgressResult = {
  /** Quests newly marked done. */
  marked: number;
  /** Reported quests already done. */
  unchanged: number;
  /** Reported ids that are not quests of the pack shown (chapters, tasks, or another pack's). */
  unknown: number;
  /** The node ids newly marked, for the live update. */
  nodeIds: string[];
};

/** Marks the reported quests of the current pack done on the account. */
export async function recordQuestProgress(
  db: Db,
  accountId: string,
  input: ProgressInput,
  gameKey = GAME_KEY,
): Promise<ProgressResult | null> {
  const pack = await currentPack(db, gameKey);
  if (!pack) return null;
  const ids = [...new Set(input.done.map((d) => d.toUpperCase()))];
  const nodes = await db.node.findMany({
    where: { packId: pack.id, packRef: { in: ids.map(ref.quest) } },
    select: { id: true, packRef: true },
  });
  const known = new Set(nodes.map((n) => questOf(n.packRef)!));
  const unknown = ids.filter((i) => !known.has(i)).length;
  if (nodes.length === 0) return { marked: 0, unchanged: 0, unknown, nodeIds: [] };
  return asAccount(db, accountId, async (tx) => {
    const done = new Set(
      (
        await tx.progress.findMany({
          where: { accountId, state: "done", nodeId: { in: nodes.map((n) => n.id) } },
          select: { nodeId: true },
        })
      ).map((p) => p.nodeId),
    );
    const fresh = nodes.filter((n) => !done.has(n.id)).map((n) => n.id);
    if (fresh.length) {
      await tx.progress.createMany({
        data: fresh.map((nodeId) => ({ accountId, nodeId, state: "done", source: "watcher" })),
        skipDuplicates: true,
      });
      await tx.progress.updateMany({
        where: { accountId, nodeId: { in: fresh }, state: { not: "done" } },
        data: { state: "done", source: "watcher" },
      });
    }
    return { marked: fresh.length, unchanged: done.size, unknown, nodeIds: fresh };
  });
}
