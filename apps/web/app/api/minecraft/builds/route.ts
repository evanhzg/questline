import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, unauthorized } from "@/lib/api";
import { currentGamePack } from "@/lib/atmons-route";
import { ghostBuilds, ghostStructure, stepGhosts } from "@/lib/ghosts";
import { minecraftDevice } from "@/lib/minecraft";
import { linkedAccount, UUID } from "@/lib/mclink";

export const dynamic = "force-dynamic";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Ghost structures (5.15), for Questline Link with the server's token:
 *   ?build=<key>    the build's structure, with what it takes
 *   ?player=<uuid>  the builds of that linked player's current walkthrough step
 *   (neither)       the library's builds with a 3D model, for /ql ghost's suggestions
 */
export async function GET(req: Request) {
  const device = await minecraftDevice(db(), req.headers.get("authorization"), [
    "MINECRAFT_SERVER",
  ]);
  if (!device) return unauthorized();
  const pack = await currentGamePack(db());
  if (!pack) return NextResponse.json({ error: "no quest book" }, { status: 404 });
  const url = new URL(req.url);
  const build = url.searchParams.get("build");
  const player = url.searchParams.get("player");
  if (build !== null) {
    if (!KEY.test(build) || build.length > 60)
      return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const g = await ghostStructure(db(), pack.id, build);
    return g ? NextResponse.json(g) : notFound();
  }
  if (player !== null) {
    if (!UUID.test(player)) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const accountId = await linkedAccount(db(), device.id, player);
    if (!accountId) return NextResponse.json({ error: "not linked" }, { status: 403 });
    return NextResponse.json(await stepGhosts(db(), accountId, pack.id));
  }
  return NextResponse.json({ builds: await ghostBuilds(db(), pack.id) });
}
