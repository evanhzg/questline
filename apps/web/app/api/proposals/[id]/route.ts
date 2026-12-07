import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { acceptProposal, decisionInput, pendingProposals, rejectProposal } from "@/lib/proposals";

export const dynamic = "force-dynamic";

/** Adds the ticked tasks of a proposal, or rejects it. Answers with the proposals still waiting. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, decisionInput);
    if ("error" in body) return body.error;
    if (body.data.action === "accept") {
      const added = await acceptProposal(db(), accountId, id, body.data.tasks);
      if (!added) return notFound();
      if (added === "invalid") {
        return NextResponse.json({ error: "invalid input" }, { status: 400 });
      }
      for (const taskId of added) publish(accountId, "task.changed", { taskId });
    } else if (!(await rejectProposal(db(), accountId, id, body.data.reason))) {
      return notFound();
    }
    publish(accountId, "proposal.changed", { proposalId: id });
    return NextResponse.json(await pendingProposals(db(), accountId));
  });
