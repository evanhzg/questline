import { NextResponse } from "next/server";
import { revertBlockGoal } from "@questline/planner/goals";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Undoes the AI's goal on one block: it gets back what it had before. */
export const POST = (_req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (id.length > 64 || !(await revertBlockGoal(db(), accountId, id))) return notFound();
    publish(accountId, "plan.changed", { day: "" });
    return NextResponse.json({ ok: true });
  });
