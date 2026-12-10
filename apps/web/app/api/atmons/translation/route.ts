import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { currentGamePack } from "@/lib/atmons-route";
import { translationStatus } from "@/lib/atmons-text";

export const dynamic = "force-dynamic";

/** How far the quest book's translation is (5.5.1): `?lang=fr`. The panel on /atmons reads it every few seconds. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const lang = new URL(req.url).searchParams.get("lang") ?? "fr";
    if (!/^[a-z]{2}$/.test(lang) || lang === "en") return notFound();
    const pack = await currentGamePack(db());
    if (!pack) return notFound();
    return NextResponse.json(await translationStatus(db(), accountId, pack.id, lang));
  });
