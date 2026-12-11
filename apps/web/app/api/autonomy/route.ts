import { NextResponse } from "next/server";
import { AutonomyError } from "@questline/planner/autonomy";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { autonomyInput, loadAutonomy, saveAutonomy } from "@/lib/autonomy";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadAutonomy(db(), accountId)));

/** One change: an area's level, the L3 budget, or a promotion suggestion put aside. */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, autonomyInput);
    if ("error" in body) return body.error;
    try {
      return NextResponse.json(await saveAutonomy(db(), accountId, body.data));
    } catch (e) {
      if (e instanceof AutonomyError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
