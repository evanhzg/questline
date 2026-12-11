import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { FriendError, redeemFriendLink } from "@/lib/friends";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

const input = z.object({ code: z.string().min(10).max(100) }).strict();

/** Uses a friend link: you and the one who sent it become friends (7.7). */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      const friendId = await redeemFriendLink(db(), accountId, body.data.code);
      publish(friendId, "friends.changed", { friendId: accountId });
      publish(accountId, "friends.changed", { friendId });
      return NextResponse.json({ friendId });
    } catch (e) {
      if (e instanceof FriendError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
