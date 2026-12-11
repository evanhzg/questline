import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { FriendError, scopeInput, setShare } from "@/lib/friends";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

const input = z.object({ scope: scopeInput, on: z.boolean() }).strict();

/** Shares one item with this friend, or stops (7.7). */
export const PUT = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      await setShare(db(), accountId, id, body.data.scope, body.data.on);
      publish(id, "friends.changed", { friendId: accountId });
      return NextResponse.json({ ok: true });
    } catch (e) {
      if (e instanceof FriendError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
