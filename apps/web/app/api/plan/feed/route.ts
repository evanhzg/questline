import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { env } from "@/lib/env";
import { feedPath, planFeedStatus, removePlanFeed, rotatePlanFeed } from "@/lib/planfeed";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await planFeedStatus(db(), accountId)));

/** Makes a new link, which replaces the old one. The link is in this answer only. */
export const POST = () =>
  withAccount(async (accountId) => {
    const token = await rotatePlanFeed(db(), accountId);
    return NextResponse.json(
      { url: env("APP_URL").replace(/\/$/, "") + feedPath(token) },
      { status: 201 },
    );
  });

export const DELETE = () =>
  withAccount(async (accountId) => {
    await removePlanFeed(db(), accountId);
    return NextResponse.json({ ok: true });
  });
