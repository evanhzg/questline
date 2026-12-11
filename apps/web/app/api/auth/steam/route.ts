import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { steamLoginUrl } from "@questline/auth";
import { env } from "@/lib/env";
import { returnPath } from "@/lib/return-path";

export const dynamic = "force-dynamic";

/**
 * Starts the Steam sign-in. An invite code from the link is kept in a short-lived cookie, and so is the
 * page to come back to: the consent screen (7.6) or a friend link (7.7), never another site.
 */
export async function GET(req: Request) {
  const appUrl = env("APP_URL");
  const state = randomBytes(16).toString("hex");
  const invite = new URL(req.url).searchParams.get("invite");
  const next = new URL(req.url).searchParams.get("next");
  const res = NextResponse.redirect(
    steamLoginUrl({ returnTo: `${appUrl}/api/auth/steam/callback?state=${state}`, realm: appUrl }),
  );
  const opts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: appUrl.startsWith("https:"),
    path: "/",
    maxAge: 900,
  };
  res.cookies.set("ql_state", state, opts);
  if (invite) res.cookies.set("ql_invite", invite, opts);
  if (returnPath(next)) res.cookies.set("ql_next", next!, opts);
  return res;
}
