import { NextResponse } from "next/server";
import { returnPath } from "@/lib/return-path";
import { syncSteamProfile } from "@/lib/profile";
import { signSession, verifySteamAssertion } from "@questline/auth";
import { db } from "@/lib/db";
import { env, ownerSteamId } from "@/lib/env";
import { signInAccount } from "@/lib/login";
import { SESSION_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

const back = (error: string) => NextResponse.redirect(`${env("APP_URL")}/login?error=${error}`);

export async function GET(req: Request) {
  const appUrl = env("APP_URL");
  const url = new URL(req.url);
  const state = url.searchParams.get("state");
  const cookieHeader = req.headers.get("cookie") ?? "";
  const cookie = (name: string) =>
    cookieHeader
      .split(/;\s*/)
      .find((c) => c.startsWith(`${name}=`))
      ?.slice(name.length + 1);

  // Anti-forgery: the state in the address must match the one this browser was given.
  if (!state || state !== cookie("ql_state")) return back("state");

  const result = await verifySteamAssertion(Object.fromEntries(url.searchParams), {
    returnTo: `${appUrl}/api/auth/steam/callback?state=${state}`,
  });
  if (!result.ok) return back("steam");

  const accountId = await signInAccount(db(), {
    steamId: result.steamId,
    ownerSteamId: ownerSteamId(),
    inviteCode: cookie("ql_invite"),
  });
  if (!accountId) return back("invite");
  // 7.8: the Steam name and picture, read in the background; sign-in never waits on Steam.
  void syncSteamProfile(db(), accountId, result.steamId).catch(() => undefined);

  // Back to the consent screen (7.6) or friend link (7.7) the sign-in started from, else the start page.
  const next = returnPath(decodeURIComponent(cookie("ql_next") ?? ""));
  const res = NextResponse.redirect(`${appUrl}${next ?? "/start"}`);
  res.cookies.set(SESSION_COOKIE, signSession(accountId, env("SESSION_SECRET")), {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https:"),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  res.cookies.delete("ql_state");
  res.cookies.delete("ql_invite");
  res.cookies.delete("ql_next");
  return res;
}
