import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { createLinkCode, listLinks } from "@/lib/mclink";

export const dynamic = "force-dynamic";

/** The Minecraft players linked to your account. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await listLinks(db(), accountId)));

/** A one-time code to type in game, `/ql link <code>`. Shown in this answer only. */
export const POST = () =>
  withAccount(async (accountId) =>
    NextResponse.json(await createLinkCode(db(), accountId), {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    }),
  );
