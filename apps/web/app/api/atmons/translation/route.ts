import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { currentGamePack, packKeyFromUrl } from "@/lib/atmons-route";
import { translationStatus } from "@/lib/atmons-text";

export const dynamic = "force-dynamic";

/** How far the quest book's translation is (5.5.1, 5.17): `?lang=fr&pack=atmons`. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const lang = new URL(req.url).searchParams.get("lang") ?? "fr";
    if (!/^[a-z]{2}$/.test(lang) || lang === "en") return notFound();
    const pack = await currentGamePack(db(), gameKey);
    if (!pack) return notFound();
    return NextResponse.json(await translationStatus(db(), accountId, pack.id, lang));
  });
