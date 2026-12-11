import { NextResponse } from "next/server";
import { asAccount } from "@questline/db";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { loadMyProfile, syncSteamProfile } from "@/lib/profile";

export const dynamic = "force-dynamic";

/** Reads your Steam name and picture again now, instead of at the next sign-in (7.8). */
export const POST = () =>
  withAccount(async (accountId) => {
    const { steamId } = await asAccount(db(), accountId, (tx) =>
      tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { steamId: true } }),
    );
    const ok = await syncSteamProfile(db(), accountId, steamId);
    if (!ok)
      return NextResponse.json(
        { error: "Steam did not answer. Try again later." },
        { status: 502 },
      );
    return NextResponse.json(await loadMyProfile(db(), accountId));
  });
