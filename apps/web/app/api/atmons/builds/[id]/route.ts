import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { buildsDecision, decideBuilds } from "@/lib/builds";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/**
 * Answers a builds proposal (5.8): accept the ticked drafts, or turn it down. The runner then writes the
 * accepted ones to the library; this route writes no game data.
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, buildsDecision);
    if ("error" in body) return body.error;
    const r = await decideBuilds(db(), accountId, id, body.data);
    if (!r) return notFound();
    if (r === "invalid") return NextResponse.json({ error: "invalid input" }, { status: 400 });
    publish(accountId, "proposal.changed", { proposalId: id });
    return NextResponse.json({ ok: true });
  });
