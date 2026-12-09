import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { plannerState } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** The week holding `?week=YYYY-MM-DD` (this week by default), the template and the calendars. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const week = new URL(req.url).searchParams.get("week") ?? undefined;
    return NextResponse.json(await plannerState(db(), accountId, week));
  });
