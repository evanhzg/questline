import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody, withAccount } from "@/lib/api";
import { steamIdOf } from "@/lib/cs2/account";
import { Cs2Error, envSources, forgetSteamCodes, loadCs2, saveSteamCodes } from "@/lib/cs2/ingest";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const input = z.object({ authCode: z.string().max(40), shareCode: z.string().max(60) }).strict();

/** Your Steam match history codes (6.1): checked with Steam, then kept encrypted. */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      await saveSteamCodes(
        db(),
        accountId,
        await steamIdOf(db(), accountId),
        body.data,
        envSources(),
      );
    } catch (e) {
      if (e instanceof Cs2Error) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
    return NextResponse.json(await loadCs2(db(), accountId));
  });

export const DELETE = () =>
  withAccount(async (accountId) => {
    await forgetSteamCodes(db(), accountId);
    return NextResponse.json(await loadCs2(db(), accountId));
  });
