import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { unauthorized } from "@/lib/api";
import { claimPcRun, PcRunError } from "@/lib/pcRuns";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * A friend's desktop agent asks for their next AI job (7.5). Desktop-agent token only; the job comes
 * with an MCP token for this run that reaches only the friend's account.
 */
export async function POST(req: Request) {
  const device = await desktopDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const base = process.env.APP_URL || new URL(req.url).origin;
  try {
    const run = await claimPcRun(db(), device.accountId, `${base}/mcp`);
    return NextResponse.json({ run });
  } catch (e) {
    if (e instanceof PcRunError) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
