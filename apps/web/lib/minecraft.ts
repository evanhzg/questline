// Quest progress the save watcher reports (5.2): the quests a Minecraft team completed, posted with a
// device token. They are marked done on the token's account, next to the ones marked by hand. The
// watcher only ever marks quests done; it never undoes one, since a hand mark may be ahead of the game.
// Questline Link (5.3) posts here too, with the team's players: the quests are then marked on the
// accounts those players linked (lib/mclink), and on no other.
import { z } from "zod";
import { asAccount, findDevice, type Db, type DeviceKind } from "@questline/db";
import { currentPack, GAME_KEY, questOf, ref } from "@questline/minecraft";
import { hashToken } from "./usage";
import { linkedAccounts, UUID } from "./mclink";

export const MAX_REPORTED = 20_000;

export const progressInput = z
  .object({
    /** The team's id, for the log; the token already says whose it is. */
    team: z.string().max(64),
    done: z.array(z.string().regex(/^[0-9A-Fa-f]{16}$/)).max(MAX_REPORTED),
    /**
     * The team's players, by UUID (Questline Link). With it, the quests go to the accounts these
     * players linked on this server; without it (the save watcher), to the token's account.
     */
    players: z
      .array(
        z
          .string()
          .transform((s) => s.toLowerCase())
          .pipe(z.string().regex(UUID)),
      )
      .max(100)
      .optional(),
  })
  .strict();
export type ProgressInput = z.infer<typeof progressInput>;

/**
 * The Minecraft server or desktop agent behind a device token, or null. Questline Link's player
 * endpoints take only a server's token (`kinds` = MINECRAFT_SERVER): a desktop agent acts for its own
 * account and nobody else.
 */
export async function minecraftDevice(
  db: Db,
  authorization: string | null,
  kinds: readonly DeviceKind[] = ["MINECRAFT_SERVER", "DESKTOP_AGENT"],
) {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  if (!match) return null;
  const device = await findDevice(db, hashToken(match[1]!));
  if (!device || !kinds.includes(device.kind)) return null;
  await asAccount(db, device.accountId, (tx) =>
    tx.device.update({ where: { id: device.id }, data: { lastSeen: new Date() } }),
  );
  return { id: device.id, accountId: device.accountId, kind: device.kind };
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
    where: { packId: pack.id, packRef: { in: ids.map((id) => ref.quest(id, gameKey)) } },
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

/** Several teams' players at once: their quests marked on each linked account (Questline Link). */
export async function recordLinkedProgress(
  db: Db,
  device: { id: string },
  input: ProgressInput & { players: string[] },
  gameKey = GAME_KEY,
) {
  const accounts = await linkedAccounts(db, device.id, input.players);
  const unlinked = input.players.filter((p) => !accounts.has(p)).length;
  const results: { accountId: string; result: ProgressResult }[] = [];
  for (const accountId of new Set(accounts.values())) {
    const result = await recordQuestProgress(db, accountId, input, gameKey);
    if (!result) return null;
    results.push({ accountId, result });
  }
  return { results, linked: accounts.size, unlinked };
}

const MC_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/** Advancements players earned, from Questline Link. Each is kept once per player as an Event. */
export const eventsInput = z
  .object({
    events: z
      .array(
        z
          .object({
            player: z
              .string()
              .transform((s) => s.toLowerCase())
              .pipe(z.string().regex(UUID)),
            type: z.literal("advancement"),
            id: z.string().max(200).regex(MC_ID),
            at: z.iso.datetime({ offset: true }),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
export type EventsInput = z.infer<typeof eventsInput>;

/**
 * Stores the events of linked players on their accounts, as `mc.advancement` events; those of
 * unlinked players are dropped. The device is noted only on its own account's events, so revoking
 * it never touches another account's rows.
 */
export async function recordMinecraftEvents(
  db: Db,
  device: { id: string; accountId: string },
  input: EventsInput,
) {
  const accounts = await linkedAccounts(
    db,
    device.id,
    input.events.map((e) => e.player),
  );
  let recorded = 0;
  let unlinked = 0;
  const byAccount = new Map<string, EventsInput["events"]>();
  for (const e of input.events) {
    const accountId = accounts.get(e.player);
    if (!accountId) {
      unlinked++;
      continue;
    }
    byAccount.set(accountId, [...(byAccount.get(accountId) ?? []), e]);
  }
  for (const [accountId, events] of byAccount) {
    const { count } = await asAccount(db, accountId, (tx) =>
      tx.event.createMany({
        data: events.map((e) => ({
          accountId,
          deviceId: accountId === device.accountId ? device.id : null,
          type: "mc.advancement",
          payload: { id: e.id, player: e.player },
          occurredAt: new Date(e.at),
          idempotencyKey: `mc.advancement:${e.player}:${e.id}`,
        })),
        skipDuplicates: true,
      }),
    );
    recorded += count;
  }
  return { recorded, unlinked };
}
