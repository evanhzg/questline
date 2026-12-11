import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { OwnAiError, testOwnKey } from "@/lib/ownAi";

export const dynamic = "force-dynamic";

/** Queues a small test job on the friend's own key. */
export const POST = () =>
  withAccount(async (accountId) => {
    try {
      return NextResponse.json({ runId: await testOwnKey(db(), accountId) });
    } catch (e) {
      if (e instanceof OwnAiError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
