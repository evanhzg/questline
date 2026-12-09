import { NextResponse } from "next/server";
import { packPlan } from "@questline/planner/store";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Plans today and the six days after it with open tasks. Blocks done, skipped or started stay. */
export const POST = () =>
  withAccount(async (accountId) => {
    const summary = await packPlan(db(), accountId);
    publish(accountId, "plan.changed", { day: summary.from });
    return NextResponse.json(summary);
  });
