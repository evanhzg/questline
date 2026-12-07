import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { aiBudget } from "@/lib/budget";

export const dynamic = "force-dynamic";

/** The signed-in player's AI budget: mode, both usage windows and the runner's queue. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await aiBudget(db(), accountId)));
