import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized } from "@/lib/api";
import { minecraftDevice } from "@/lib/minecraft";
import { publish } from "@/lib/realtime";
import { recordSituation, situationInput } from "@/lib/situation";

export const dynamic = "force-dynamic";

/**
 * A linked player's situation from Questline Link (5.9): the kinds the server and the player share,
 * kept on the account the player linked on this server. 403 when the player is not linked there.
 */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const body = await parseBody(req, situationInput);
  if ("error" in body) return body.error;
  const r = await recordSituation(db(), device, body.data);
  if (!r) return NextResponse.json({ error: "not linked" }, { status: 403 });
  publish(r.accountId, "situation.changed", { player: body.data.player });
  return NextResponse.json({ ok: true });
}
