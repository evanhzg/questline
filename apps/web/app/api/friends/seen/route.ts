import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { savePrefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

/** You looked at what friends share: what they shared until now is no longer news (7.7). */
export const POST = () =>
  withAccount(async (accountId) => {
    await savePrefs(db(), accountId, { friendsSeenAt: new Date().toISOString() });
    return NextResponse.json({ ok: true });
  });
