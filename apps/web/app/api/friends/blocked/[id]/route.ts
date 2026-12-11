import { NextResponse } from "next/server";
import { notFound, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { unblock } from "@/lib/friends";

export const dynamic = "force-dynamic";

/** Lifts your block. A new friend link makes you friends again (7.7). */
export const DELETE = (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (!(await unblock(db(), accountId, id))) return notFound();
    return NextResponse.json({ ok: true });
  });
