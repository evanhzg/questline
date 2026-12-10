import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, unauthorized } from "@/lib/api";
import { currentGamePack } from "@/lib/atmons-route";
import { minecraftDevice } from "@/lib/minecraft";
import { captureInput, maySendStructures, recordStructure } from "@/lib/structures";

export const dynamic = "force-dynamic";

/**
 * A build captured in game by Questline Link (5.11, /ql capture): the blocks between two corners, kept
 * on the token's account until the runner publishes them. Only the owner's server sends captures.
 */
export async function POST(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  if (!(await maySendStructures(db(), device.accountId)))
    return NextResponse.json({ error: "only the owner's server sends builds" }, { status: 403 });
  const body = await parseBody(req, captureInput);
  if ("error" in body) return body.error;
  const pack = await currentGamePack(db());
  if (!pack) return notFound();
  const { build, player, ...raw } = body.data;
  const r = await recordStructure(db(), device.accountId, pack.id, {
    build,
    source: "capture",
    label: player ?? null,
    raw,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, blocks: body.data.blocks.length });
}
