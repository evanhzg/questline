import { createHash } from "node:crypto";
import { z } from "zod";
import { asAccount, findDevice, type Db } from "@questline/db";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** One reading of the two Pro plan windows, as Claude Code's status line reports them. */
export const usageInput = z
  .object({
    fiveHourPct: z.number().min(0).max(100),
    fiveHourResetsAt: z.iso.datetime(),
    weekPct: z.number().min(0).max(100),
    weekResetsAt: z.iso.datetime(),
  })
  .strict();
export type UsageInput = z.infer<typeof usageInput>;

/** A status line refreshes often. Keep one reading a minute per account, and the newest one wins. */
export const MIN_GAP_MS = 60_000;

/** The desktop agent behind a device token, or null. Other kinds of token are refused. */
export async function desktopDevice(db: Db, authorization: string | null) {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  if (!match) return null;
  const device = await findDevice(db, hashToken(match[1]!));
  if (!device || device.kind !== "DESKTOP_AGENT") return null;
  await asAccount(db, device.accountId, (tx) =>
    tx.device.update({ where: { id: device.id }, data: { lastSeen: new Date() } }),
  );
  return { id: device.id, accountId: device.accountId };
}

/** The account behind a desktop-agent device token, or null. Only that kind of token may post usage. */
export const accountForDevice = async (db: Db, authorization: string | null) =>
  (await desktopDevice(db, authorization))?.accountId ?? null;

export async function recordUsage(
  db: Db,
  accountId: string,
  input: UsageInput,
  source: "statusline" | "runner" | "manual",
  now = new Date(),
) {
  return asAccount(db, accountId, async (tx) => {
    const last = await tx.usageReading.findFirst({
      where: { accountId },
      orderBy: { readAt: "desc" },
    });
    if (last && now.getTime() - last.readAt.getTime() < MIN_GAP_MS)
      return { stored: false as const };
    await tx.usageReading.create({
      data: {
        accountId,
        source,
        readAt: now,
        fiveHourPct: input.fiveHourPct,
        fiveHourResetsAt: new Date(input.fiveHourResetsAt),
        weekPct: input.weekPct,
        weekResetsAt: new Date(input.weekResetsAt),
      },
    });
    return { stored: true as const };
  });
}

export const latestUsage = (db: Db, accountId: string) =>
  asAccount(db, accountId, (tx) =>
    tx.usageReading.findFirst({
      where: { accountId },
      orderBy: { readAt: "desc" },
      select: {
        fiveHourPct: true,
        fiveHourResetsAt: true,
        weekPct: true,
        weekResetsAt: true,
        source: true,
        readAt: true,
      },
    }),
  );
