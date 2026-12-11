import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { atmonsBook, atmonsDone, atmonsInput, setAtmons } from "@/lib/atmons";
import { packKeyFromUrl } from "@/lib/atmons-route";

/** The quests you have done in the pack shown (`?pack=`, defaults to `atmons`), by id. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const book = await atmonsBook(db(), gameKey);
    if (!book) return notFound();
    return NextResponse.json({
      version: book.pack.version,
      done: await atmonsDone(db(), accountId, book.pack.id, gameKey),
    });
  });

export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const body = await parseBody(req, atmonsInput);
    if ("error" in body) return body.error;
    const id = await setAtmons(db(), accountId, body.data, gameKey);
    if (!id) return notFound();
    publish(accountId, "progress.changed", { nodeId: id });
    return NextResponse.json({ ok: true });
  });
