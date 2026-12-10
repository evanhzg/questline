import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized } from "@/lib/api";
import { minecraftDevice } from "@/lib/minecraft";
import { exportPartInput, mayExport, recordExportPart } from "@/lib/situation";

export const dynamic = "force-dynamic";

/**
 * One part of the server's recipe export from Questline Link (5.9, /ql export), kept on the token's
 * account. The runner turns a complete export of the owner's server into the shared recipe graph.
 */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  if (!(await mayExport(db(), device.accountId)))
    return NextResponse.json({ error: "only the owner's server sends recipes" }, { status: 403 });
  const body = await parseBody(req, exportPartInput);
  if ("error" in body) return body.error;
  return NextResponse.json(await recordExportPart(db(), device, body.data));
}
