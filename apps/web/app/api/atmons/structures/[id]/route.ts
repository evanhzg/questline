import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { decideStructure, structureDecision } from "@/lib/structures";

export const dynamic = "force-dynamic";

/**
 * Answers the AI's 3D model of a build (5.12): accept or turn down. The runner then publishes an accepted
 * one for every account; this route writes no game data.
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, structureDecision);
    if ("error" in body) return body.error;
    const r = await decideStructure(db(), accountId, id, body.data);
    if (!r) return notFound();
    publish(accountId, "proposal.changed", { proposalId: id });
    return NextResponse.json({ ok: true });
  });
