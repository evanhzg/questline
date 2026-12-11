import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { createInvite, InviteError, listInvites } from "@/lib/invites";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await listInvites(db(), accountId)));

/** Makes an invite link for one person, valid 7 days. The link is shown once. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    try {
      const { code, expiresAt } = await createInvite(db(), accountId);
      const base = process.env.APP_URL || new URL(req.url).origin;
      return NextResponse.json({ link: `${base}/login?invite=${code}`, expiresAt });
    } catch (e) {
      if (e instanceof InviteError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
