import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { AccountError, deleteAccount } from "@/lib/account";
import { SESSION_COOKIE } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Deletes the account and all it holds, then signs out. Needs the display name typed back. */
export const DELETE = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, z.object({ confirm: z.string() }).strict());
    if ("error" in body) return body.error;
    try {
      if (!(await deleteAccount(db(), accountId, body.data.confirm))) return notFound();
    } catch (e) {
      if (e instanceof AccountError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
    const res = NextResponse.json({ deleted: true });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  });
