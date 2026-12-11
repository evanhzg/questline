import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { createFriendLink, FriendError } from "@/lib/friends";

export const dynamic = "force-dynamic";

/** A friend link for someone already on Questline: one use, 7 days, shown once (7.7). */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    try {
      const { code, expiresAt } = await createFriendLink(db(), accountId);
      const base = process.env.APP_URL || new URL(req.url).origin;
      return NextResponse.json({ link: `${base}/friends?add=${code}`, expiresAt });
    } catch (e) {
      if (e instanceof FriendError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
