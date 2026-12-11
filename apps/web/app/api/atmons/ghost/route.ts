import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { currentGamePack, packKeyFromUrl } from "@/lib/atmons-route";
import { ghostRequestInput, requestGhost } from "@/lib/ghosts";

export const dynamic = "force-dynamic";

/**
 * "Ghost in game" (5.16, 5.17): the build's ghost waits for the account's linked players, and Questline Link
 * places it where they look within seconds, or next time they are online (for a day).
 */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const body = await parseBody(req, ghostRequestInput);
    if ("error" in body) return body.error;
    const pack = await currentGamePack(db(), gameKey);
    if (!pack) return notFound();
    const r = await requestGhost(db(), accountId, pack.id, body.data.build);
    if (!r.ok)
      return NextResponse.json(
        { error: r.reason },
        { status: r.reason === "no model" ? 404 : 409 },
      );
    return NextResponse.json({ ok: true, players: r.players });
  });
