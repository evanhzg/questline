import { NextResponse } from "next/server";
import { pendingEvolution, scanEvolutionSignals } from "@questline/planner/evolution-store";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { toEvolutionView } from "@/lib/evolution";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** Pending evolution signal proposals (7.2) for this account. */
export const GET = () =>
  withAccount(async (accountId) => {
    const signals = (await pendingEvolution(db(), accountId)).map(toEvolutionView);
    return NextResponse.json({ signals });
  });

/** Runs the rules-only evolution scan on demand and returns the waiting signals. */
export const POST = () =>
  withAccount(async (accountId) => {
    const scan = await scanEvolutionSignals(db(), accountId);
    for (const proposalId of scan.proposalIds) {
      publish(accountId, "proposal.changed", { proposalId });
    }
    const signals = (await pendingEvolution(db(), accountId)).map(toEvolutionView);
    return NextResponse.json({ scan, signals });
  });
