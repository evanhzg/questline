import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, unauthorized } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { minecraftDevice, progressInput, recordQuestProgress } from "@/lib/minecraft";

export const dynamic = "force-dynamic";

/** The save watcher posts a team's completed quests here with a device token. */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const body = await parseBody(req, progressInput);
  if ("error" in body) return body.error;
  const r = await recordQuestProgress(db(), device.accountId, body.data);
  if (!r) return notFound();
  // One nudge is enough for the open screens to reload; a long list is not sent one by one.
  for (const nodeId of r.nodeIds.slice(0, 20))
    publish(device.accountId, "progress.changed", { nodeId });
  const { nodeIds: _ids, ...counts } = r;
  return NextResponse.json(counts, { status: r.marked ? 201 : 200 });
}
