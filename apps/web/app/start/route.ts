import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { loadPrefs } from "@/lib/prefs";
import { currentAccountId } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Where Questline opens (4.1): the start page you chose. Signing in and the home-screen icon come here. */
export async function GET() {
  const appUrl = env("APP_URL");
  const accountId = await currentAccountId();
  if (!accountId) return NextResponse.redirect(`${appUrl}/login`);
  const { prefs } = await loadPrefs(db(), accountId);
  return NextResponse.redirect(`${appUrl}${prefs.startPage}`);
}
