import { NextResponse } from "next/server";
import { appliedLines } from "@questline/planner/autonomy";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { undoAiChange, undoInput } from "@/lib/autonomy";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Undoes one change the AI applied on its own. 409 when it was changed since. Answers with the list. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, undoInput);
    if ("error" in body) return body.error;
    const { result, taskId } = await undoAiChange(db(), accountId, id, body.data.index);
    if (result === "missing") return notFound();
    if (result === "changed")
      return NextResponse.json(
        { error: "It was changed since, so it stays as it is." },
        { status: 409 },
      );
    if (taskId) publish(accountId, "task.changed", { taskId });
    publish(accountId, "proposal.changed", { proposalId: id });
    return NextResponse.json(await appliedLines(db(), accountId));
  });
