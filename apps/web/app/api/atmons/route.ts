import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { atmonsBook, atmonsDone, atmonsInput, setAtmons } from "@/lib/atmons";

/** The quests you have done in the pack shown, by id. */
export const GET = () =>
  withAccount(async (accountId) => {
    const book = await atmonsBook(db());
    if (!book) return notFound();
    return NextResponse.json({
      version: book.pack.version,
      done: await atmonsDone(db(), accountId, book.pack.id),
    });
  });

export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, atmonsInput);
    if ("error" in body) return body.error;
    const id = await setAtmons(db(), accountId, body.data);
    if (!id) return notFound();
    publish(accountId, "progress.changed", { nodeId: id });
    return NextResponse.json({ ok: true });
  });
