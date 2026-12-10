import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, unauthorized } from "@/lib/api";
import { publish } from "@/lib/realtime";
import {
  minecraftDevice,
  progressInput,
  recordLinkedProgress,
  recordQuestProgress,
} from "@/lib/minecraft";

export const dynamic = "force-dynamic";

/**
 * A team's completed quests, with a device token. From the save watcher: marked on the token's
 * account. From Questline Link, with the team's players: marked on the accounts they linked.
 */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const body = await parseBody(req, progressInput);
  if ("error" in body) return body.error;
  const { players } = body.data;
  if (players) {
    if (device.kind !== "MINECRAFT_SERVER") return unauthorized();
    const r = await recordLinkedProgress(db(), device, { ...body.data, players });
    if (!r) return notFound();
    let marked = 0;
    for (const { accountId, result } of r.results) {
      marked += result.marked;
      for (const nodeId of result.nodeIds.slice(0, 20))
        publish(accountId, "progress.changed", { nodeId });
    }
    return NextResponse.json(
      { marked, linked: r.linked, unlinked: r.unlinked },
      { status: marked ? 201 : 200 },
    );
  }
  const r = await recordQuestProgress(db(), device.accountId, body.data);
  if (!r) return notFound();
  // One nudge is enough for the open screens to reload; a long list is not sent one by one.
  for (const nodeId of r.nodeIds.slice(0, 20))
    publish(device.accountId, "progress.changed", { nodeId });
  const { nodeIds: _ids, ...counts } = r;
  return NextResponse.json(counts, { status: r.marked ? 201 : 200 });
}
