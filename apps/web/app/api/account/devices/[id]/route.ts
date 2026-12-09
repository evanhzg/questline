import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, withAccount } from "@/lib/api";
import { listDevices, revokeDevice } from "@/lib/account";

export const dynamic = "force-dynamic";

export const DELETE = (_req: Request, ctx: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await ctx.params;
    if (!(await revokeDevice(db(), accountId, id))) return notFound();
    return NextResponse.json(await listDevices(db(), accountId));
  });
