import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized } from "@/lib/api";
import { eventsInput, minecraftDevice, recordMinecraftEvents } from "@/lib/minecraft";

export const dynamic = "force-dynamic";

/** Advancements earned by players on a server running Questline Link, kept on linked accounts. */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const body = await parseBody(req, eventsInput);
  if ("error" in body) return body.error;
  const r = await recordMinecraftEvents(db(), device, body.data);
  return NextResponse.json(r, { status: r.recorded ? 201 : 200 });
}
