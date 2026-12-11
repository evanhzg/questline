import { NextResponse } from "next/server";
import { decideEvolution, pendingEvolution } from "@questline/planner/evolution-store";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { evolutionDecisionInput, toEvolutionView } from "@/lib/evolution";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Applies or dismisses an evolution signal proposal (7.2). */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, evolutionDecisionInput);
    if ("error" in body) return body.error;
    const result = await decideEvolution(db(), accountId, id, body.data);
    if (!result) return notFound();
    if (result === "invalid") {
      return NextResponse.json({ error: "invalid input" }, { status: 400 });
    }
    publish(accountId, "proposal.changed", { proposalId: id });
    if (result.createdTaskId) {
      publish(accountId, "task.changed", { taskId: result.createdTaskId });
    }
    for (const taskId of result.updatedTaskIds ?? []) {
      publish(accountId, "task.changed", { taskId });
    }
    if (result.replanned) {
      publish(accountId, "plan.changed", { day: result.replanned.from });
    }
    const signals = (await pendingEvolution(db(), accountId)).map(toEvolutionView);
    return NextResponse.json({ result, signals });
  });
