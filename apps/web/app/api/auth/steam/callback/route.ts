import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { decideLogin, signSession, verifySteamAssertion } from "@questline/auth";
import { db } from "@/lib/db";
import { env, ownerSteamId } from "@/lib/env";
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

  const prisma = db();
  const existing = await prisma.account.findUnique({ where: { steamId: result.steamId } });
  const inviteCode = cookie("ql_invite");
  const invite = inviteCode
    ? await prisma.invite.findFirst({
        where: {
          codeHash: createHash("sha256").update(inviteCode).digest("hex"),
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      })
    : null;

  const decision = decideLogin({
    steamId: result.steamId,
    ownerSteamId: ownerSteamId(),
    accountExists: !!existing,
    inviteValid: !!invite,
  });
  if (decision === "deny") return back("invite");

  let accountId = existing?.id;
  if (!accountId) {
    const created = await prisma.$transaction(async (tx) => {
      if (decision === "create-from-invite" && invite) {
        await tx.invite.update({ where: { id: invite.id }, data: { usedAt: new Date() } });
      }
      return tx.account.create({
        data: {
          steamId: result.steamId,
          displayName: `Player ${result.steamId.slice(-4)}`,
          isOwner: decision === "create-owner",
        },
      });
    });
    accountId = created.id;
  }

  const res = NextResponse.redirect(`${appUrl}/todo`);
  res.cookies.set(SESSION_COOKIE, signSession(accountId, env("SESSION_SECRET")), {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https:"),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  res.cookies.delete("ql_state");
  res.cookies.delete("ql_invite");
  return res;
}
