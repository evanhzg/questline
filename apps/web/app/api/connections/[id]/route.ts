import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { disconnect } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/** Disconnects an app: its tokens stop working at once. */
export const DELETE = (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const ok = await disconnect(db(), accountId, id);
    return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
  });
