import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { loadOwnAi, OwnAiError, ownAiInput, saveOwnAi } from "@/lib/ownAi";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadOwnAi(db(), accountId)));

/** One change: a key (sealed at once, never sent back), removing it, the monthly cap, or the mode. */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, ownAiInput);
    if ("error" in body) return body.error;
    try {
      return NextResponse.json(await saveOwnAi(db(), accountId, body.data));
    } catch (e) {
      if (e instanceof OwnAiError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
