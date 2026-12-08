// Screen readings: something on the player's side reads a game screen and sends only its text here —
// the desktop agent for MW4, the browser for GTA 6 screenshots. The server parses it with the game
// adapter, so a device or a page can only ever send text, never a reference to what it changes, and
// the result waits on the game's page until the player applies the fields they tick, or dismisses it.
import { z } from "zod";
import { asAccount, Prisma, type Db } from "@questline/db";
import { readScreen as readGta6, type ReadField as Gta6Field } from "@questline/gta6";
import { readScreen as readMw4, type ReadField as Mw4Field } from "@questline/mw4";
import { mark, setCount } from "./camos";
import { applyGta6 } from "./gta6";

export const GAMES = ["mw4", "gta6"] as const;
export type Game = (typeof GAMES)[number];

/** The `?game=` of a request, MW4 when there is none, or null when it names no game. */
export function gameParam(req: Request): Game | null {
  const asked = new URL(req.url).searchParams.get("game") ?? "mw4";
  return (GAMES as readonly string[]).includes(asked) ? (asked as Game) : null;
}

const box = {
  text: z.string().max(300),
  x: z.number().int().min(0).max(20_000),
  y: z.number().int().min(0).max(20_000),
  w: z.number().int().min(0).max(20_000),
  h: z.number().int().min(0).max(20_000),
};
const size = {
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
};
const shot = {
  imageHash: z.string().regex(/^[0-9a-f]{64}$/),
  capturedAt: z.iso.datetime(),
};

/** What is posted: where the screen came from and the text read on it. No image. */
export const readingInput = z.discriminatedUnion("game", [
  // The desktop agent, on the gaming PC.
  z
    .object({
      game: z.literal("mw4"),
      source: z.enum(["hotkey", "steam"]),
      ...shot,
      screen: z
        .object({
          ...size,
          lines: z.array(z.object(box).strict()).max(500),
          counters: z
            .array(
              z
                .object({
                  ...box,
                  conf: z.number().min(-1).max(100).optional(),
                  sure: z.boolean(),
                })
                .strict(),
            )
            .max(200),
        })
        .strict(),
    })
    .strict(),
  // A PS5 screenshot read in the player's browser on /gta6.
  z
    .object({
      game: z.literal("gta6"),
      source: z.literal("upload"),
      ...shot,
      screen: z.object({ ...size, lines: z.array(z.object(box).strict()).max(500) }).strict(),
    })
    .strict(),
]);
export type ReadingInput = z.infer<typeof readingInput>;

export const decisionInput = z.union([
  z
    .object({ action: z.literal("apply"), fields: z.array(z.number().int().min(0)).max(100) })
    .strict(),
  z.object({ action: z.literal("dismiss") }).strict(),
]);

/** A field from either game: MW4's carry a mode, GTA 6's do not. */
export type ReadField = Mw4Field | Gta6Field;

export type PendingReading = {
  id: string;
  game: Game;
  subject: string;
  source: string;
  capturedAt: string;
  fields: ReadField[];
  notes: string[];
};

const SKIPPED: Record<Game, string> = {
  mw4: "not a camo screen",
  gta6: "nothing about GTA 6 progress",
};

/** The game adapter's reading of a screen, or null if the screen is not one it knows. */
function parse(
  input: ReadingInput,
): { subject: string; fields: ReadField[]; notes: string[] } | null {
  if (input.game === "mw4") {
    const r = readMw4(input.screen);
    return r && { subject: r.weaponName, fields: r.fields, notes: r.notes };
  }
  return readGta6(input.screen);
}

/**
 * Stores what a screen says, if the game's adapter finds anything on it. The same screenshot twice is
 * stored once. Returns the reading's id, or why there is none.
 */
export async function recordReading(
  db: Db,
  accountId: string,
  deviceId: string | null,
  input: ReadingInput,
): Promise<{ id: string; created: boolean } | { skipped: string }> {
  const reading = parse(input);
  if (!reading) return { skipped: SKIPPED[input.game] };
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
          subject: reading.subject,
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

/** One game's readings waiting for the player, newest first. */
export const pendingReadings = (
  db: Db,
  accountId: string,
  game: Game = "mw4",
): Promise<PendingReading[]> =>
  asAccount(db, accountId, async (tx) => {
    const rows = await tx.reading.findMany({
      where: { accountId, game, status: "PENDING" },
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
      game,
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
    const { fields, game } = await tx.reading.findUniqueOrThrow({
      where: { id },
      select: { fields: true, game: true },
    });
    const all = fields as ReadField[];
    const changed: string[] = [];
    for (const i of new Set(picks)) {
      const f = all[i];
      if (!f) continue;
      let ids: string[] | null = null;
      if (game === "gta6") {
        const input =
          f.count !== undefined
            ? { ref: f.ref, count: f.count }
            : f.done
              ? { ref: f.ref, done: true }
              : null;
        const node = input && (await applyGta6(tx, accountId, input, "ocr"));
        ids = node ? [node] : null;
      } else if ("mode" in f && f.mode !== undefined && f.count !== undefined) {
        ids = await setCount(tx, accountId, f.ref, f.mode, f.count, "ocr");
      } else if (f.done) {
        ids = await mark(tx, accountId, f.ref, true, "ocr");
      }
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
