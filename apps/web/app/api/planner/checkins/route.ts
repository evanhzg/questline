import { NextResponse } from "next/server";
import { asAccount } from "@questline/db";
import { pendingCheckIns } from "@questline/planner/checkin";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Blocks that ended in the last six hours and wait for your check-in (3.6). */
export const GET = () =>
  withAccount(async (accountId) => {
    const checkins = await asAccount(db(), accountId, (tx) =>
      pendingCheckIns(tx, accountId, new Date()),
    );
    return NextResponse.json({ checkins });
  });
