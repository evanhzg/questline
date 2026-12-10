import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized } from "@/lib/api";
import { ghostDeliveryInput, takeGhostRequests } from "@/lib/ghosts";
import { minecraftDevice } from "@/lib/minecraft";

export const dynamic = "force-dynamic";

/**
 * Questline Link, every few seconds with its online players (5.16): the ghosts asked for on the website
 * for those linked on this server, handed over once.
 */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const body = await parseBody(req, ghostDeliveryInput);
  if ("error" in body) return body.error;
  return NextResponse.json({
    ghosts: await takeGhostRequests(db(), device.id, body.data.players),
  });
}
