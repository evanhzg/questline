import { NextResponse } from "next/server";
import { NowError, startBlock } from "@questline/planner/now";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Marks a task block under way. */
export const POST = (_req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (id.length > 64) return notFound();
    try {
      if (!(await startBlock(db(), accountId, id))) return notFound();
    } catch (e) {
      if (e instanceof NowError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
    publish(accountId, "plan.changed", { day: "" });
    return NextResponse.json({ ok: true });
  });
