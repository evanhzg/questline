import { NextResponse } from "next/server";
import { notFound, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { blockFriend } from "@/lib/friends";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Blocks a friend: the friendship ends and they no longer see you (7.7). */
export const POST = (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (!(await blockFriend(db(), accountId, id))) return notFound();
    publish(id, "friends.changed", { friendId: accountId });
    return NextResponse.json({ ok: true });
  });
