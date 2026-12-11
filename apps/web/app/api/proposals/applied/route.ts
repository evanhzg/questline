import { NextResponse } from "next/server";
import { appliedLines } from "@questline/planner/autonomy";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

/** The AI's own changes of the last two days, for the "Done by the AI" panel. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await appliedLines(db(), accountId)));
