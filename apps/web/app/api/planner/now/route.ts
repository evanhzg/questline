import { NextResponse } from "next/server";
import { asAccount } from "@questline/db";
import { loadNow } from "@questline/planner/now";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

/** The block under way, the next one, and how many wait for a check-in (3.7). */
export const GET = () =>
  withAccount(async (accountId) =>
    NextResponse.json(await asAccount(db(), accountId, (tx) => loadNow(tx, accountId, new Date()))),
  );
