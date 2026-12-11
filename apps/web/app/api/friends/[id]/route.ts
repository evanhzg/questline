import { NextResponse } from "next/server";
import { notFound, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { removeFriend } from "@/lib/friends";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Ends a friendship; both stop sharing with each other (7.7). */
export const DELETE = (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (!(await removeFriend(db(), accountId, id))) return notFound();
    publish(id, "friends.changed", { friendId: accountId });
    return NextResponse.json({ ok: true });
  });
