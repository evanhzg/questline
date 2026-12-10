import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, unauthorized } from "@/lib/api";
import { minecraftDevice } from "@/lib/minecraft";
import { linkedAccount, UUID } from "@/lib/mclink";
import { askAnswer } from "@/lib/mcquest";

export const dynamic = "force-dynamic";

/** The answer to `/ql ask`, polled by the server: `?run=<id>&player=<uuid>`. */
export async function GET(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const url = new URL(req.url);
  const run = url.searchParams.get("run") ?? "";
  const player = (url.searchParams.get("player") ?? "").toLowerCase();
  if (!UUID.test(player) || !/^[a-z0-9]{1,40}$/.test(run))
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  const accountId = await linkedAccount(db(), device.id, player);
  if (!accountId) return NextResponse.json({ error: "not linked" }, { status: 403 });
  const answer = await askAnswer(db(), accountId, run);
  return answer ? NextResponse.json(answer) : notFound();
}
