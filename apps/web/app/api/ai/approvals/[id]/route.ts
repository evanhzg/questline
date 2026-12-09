import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { aiBudget } from "@/lib/budget";
import { publish } from "@/lib/realtime";
import { APPROVAL_ACTIONS, ApprovalError, decideApproval, loadAi } from "@/lib/ai";

export const dynamic = "force-dynamic";

const input = z.object({ action: z.enum(APPROVAL_ACTIONS) }).strict();

/** Answers a run waiting for your OK: approve, the cheaper option, after the reset, or cancel. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      if (!(await decideApproval(db(), accountId, id, body.data.action))) return notFound();
    } catch (e) {
      if (e instanceof ApprovalError)
        return NextResponse.json({ error: e.message }, { status: 409 });
      throw e;
    }
    // The budget chip counts the runs waiting: tell the open pages.
    const b = await aiBudget(db(), accountId);
    publish(accountId, "ai.budget", {
      fiveHourPct: b.fiveHourPct ?? 0,
      weekPct: b.weekPct ?? 0,
      mode: b.mode,
    });
    return NextResponse.json(await loadAi(db(), accountId));
  });
