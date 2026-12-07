// Screen readings: the desktop agent reads a game screen and sends the text here. The server parses
// it with the game adapter, so a device can only ever send text, never a camo reference, and the
// result waits on /camos until the player applies the fields they tick, or dismisses it.
import { z } from "zod";
import { asAccount, Prisma, type Db } from "@questline/db";
import { readScreen, type ReadField } from "@questline/mw4";
import { mark, setCount } from "./camos";

const box = {
  text: z.string().max(300),
  x: z.number().int().min(0).max(20_000),
  y: z.number().int().min(0).max(20_000),
  w: z.number().int().min(0).max(20_000),
  h: z.number().int().min(0).max(20_000),
};

/** What the agent posts: where the screen came from and the text read on it. No image. */
export const readingInput = z
  .object({
    game: z.literal("mw4"),
    source: z.enum(["hotkey", "steam"]),
    imageHash: z.string().regex(/^[0-9a-f]{64}$/),
    capturedAt: z.iso.datetime(),
    screen: z
      .object({
        width: z.number().int().min(1).max(20_000),
        height: z.number().int().min(1).max(20_000),
        lines: z.array(z.object(box).strict()).max(500),
        counters: z
          .array(
            z
              .object({ ...box, conf: z.number().min(-1).max(100).optional(), sure: z.boolean() })
              .strict(),
          )
          .max(200),
      })
      .strict(),
  })
  .strict();
export type ReadingInput = z.infer<typeof readingInput>;

export const decisionInput = z.union([
  z
    .object({ action: z.literal("apply"), fields: z.array(z.number().int().min(0)).max(100) })
    .strict(),
  z.object({ action: z.literal("dismiss") }).strict(),
]);

export type PendingReading = {
  id: string;
  subject: string;
  source: string;
  capturedAt: string;
  fields: ReadField[];
  notes: string[];
};

/**
 * Stores what a screen says, if it is a camo screen. The same screenshot twice is stored once.
 * Returns the reading's id, or why there is none.
 */
export async function recordReading(
  db: Db,
  accountId: string,
  deviceId: string | null,
  input: ReadingInput,
): Promise<{ id: string; created: boolean } | { skipped: "not a camo screen" }> {
  const reading = readScreen(input.screen);
  if (!reading) return { skipped: "not a camo screen" };
  const known = () =>
    asAccount(db, accountId, (tx) =>
      tx.reading.findUnique({
        where: { accountId_imageHash: { accountId, imageHash: input.imageHash } },
        select: { id: true },
      }),
    );
  const before = await known();
  if (before) return { id: before.id, created: false };
  try {
    const row = await asAccount(db, accountId, (tx) =>
      tx.reading.create({
        data: {
          accountId,
          deviceId,
          game: input.game,
          source: input.source,
          imageHash: input.imageHash,
          subject: reading.weaponName,
          fields: reading.fields,
          notes: reading.notes,
          screen: input.screen,
          capturedAt: new Date(input.capturedAt),
        },
        select: { id: true },
      }),
    );
    return { id: row.id, created: true };
  } catch (e) {
    // The same screen sent twice at once: the other request stored it.
    const other = isUniqueViolation(e) ? await known() : null;
    if (other) return { id: other.id, created: false };
    throw e;
  }
}

/** Readings waiting for the player, newest first. */
export const pendingReadings = (db: Db, accountId: string): Promise<PendingReading[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.reading.findMany({
      where: { accountId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        subject: true,
        source: true,
        capturedAt: true,
        fields: true,
        notes: true,
      },
    });
    return rows.map((r) => ({
      ...r,
      capturedAt: r.capturedAt.toISOString(),
      fields: r.fields as ReadField[],
      notes: r.notes as string[],
    }));
  });

/**
 * Applies the chosen fields of a pending reading, in one transaction, and closes it.
 * Returns the node ids that changed, or null if there is no such pending reading.
 */
export async function applyReading(
  db: Db,
  accountId: string,
  id: string,
  picks: number[],
): Promise<string[] | null> {
  return asAccount(db, accountId, async (tx) => {
    // Closing first, and only if still pending, means two screens applying at once apply it once.
    const closed = await tx.reading.updateMany({
      where: { id, accountId, status: "PENDING" },
      data: {
        status: "APPLIED",
        applied: [...new Set(picks)].sort((a, b) => a - b),
        decidedAt: new Date(),
      },
    });
    if (!closed.count) return null;
    const { fields } = await tx.reading.findUniqueOrThrow({
      where: { id },
      select: { fields: true },
    });
    const all = fields as ReadField[];
    const changed: string[] = [];
    for (const i of new Set(picks)) {
      const f = all[i];
      if (!f) continue;
      const ids =
        f.mode !== undefined && f.count !== undefined
          ? await setCount(tx, accountId, f.ref, f.mode, f.count, "ocr")
          : f.done
            ? await mark(tx, accountId, f.ref, true, "ocr")
            : null;
      if (ids) changed.push(...ids);
    }
    return changed;
  });
}

/** Closes a pending reading without applying anything. False if there is no such pending reading. */
export const dismissReading = (db: Db, accountId: string, id: string) =>
  asAccount(db, accountId, async (tx) => {
    const r = await tx.reading.updateMany({
      where: { id, accountId, status: "PENDING" },
      data: { status: "DISMISSED", decidedAt: new Date() },
    });
    return r.count > 0;
  });

export const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
