import { NextResponse } from "next/server";
import { unauthorized } from "@/lib/api";
import { wantedDemos } from "@/lib/cs2/demos";
import { db } from "@/lib/db";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * FACEIT demos the desktop agent may download for the member (6.2): their recent FACEIT matches with
 * no demo yet, each with a signed link. Empty unless FACEIT's Downloads API token is set.
 */
export async function GET(req: Request) {
  const device = await desktopDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const demos = await wantedDemos(db(), device.accountId, {
    faceitKey: process.env.FACEIT_API_KEY || undefined,
    downloadsToken: process.env.FACEIT_DOWNLOADS_TOKEN || undefined,
  });
  return NextResponse.json({ demos });
}
