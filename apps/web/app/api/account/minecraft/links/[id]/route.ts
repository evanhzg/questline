import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { listLinks, unlink } from "@/lib/mclink";

export const dynamic = "force-dynamic";

/** Unlinks a Minecraft player: that server's token can no longer act for your account for them. */
export const DELETE = (_req: Request, ctx: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await ctx.params;
    if (!(await unlink(db(), accountId, id))) return notFound();
    return NextResponse.json(await listLinks(db(), accountId));
  });
