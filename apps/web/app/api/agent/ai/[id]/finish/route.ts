import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized } from "@/lib/api";
import { finishPcRun, pcResultInput } from "@/lib/pcRuns";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/** The desktop agent reports a run it took (7.5). Only that account's running PC run is updated. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const device = await desktopDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const { id } = await params;
  const body = await parseBody(req, pcResultInput);
  if ("error" in body) return body.error;
  const ok = await finishPcRun(db(), device.accountId, id, body.data);
  if (!ok) return NextResponse.json({ error: "No such run in progress." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
