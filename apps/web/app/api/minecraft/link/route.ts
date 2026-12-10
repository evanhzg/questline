import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, unauthorized } from "@/lib/api";
import { minecraftDevice } from "@/lib/minecraft";
import { linkInput, redeemLinkCode } from "@/lib/mclink";

export const dynamic = "force-dynamic";

/** `/ql link <code>`: a server links the player who typed the code to the code's account. */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const body = await parseBody(req, linkInput);
  if ("error" in body) return body.error;
  if (!(await redeemLinkCode(db(), device.id, body.data))) return notFound();
  return NextResponse.json({ linked: true }, { status: 201 });
}
