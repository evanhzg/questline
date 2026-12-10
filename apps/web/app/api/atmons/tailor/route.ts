import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { changeTailor, tailorChangeInput } from "@/lib/tailor";

/** Undo one of the AI's changes to your tailored walkthrough, or mark a step it added done (5.10). */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, tailorChangeInput);
    if ("error" in body) return body.error;
    if (!(await changeTailor(db(), accountId, body.data))) return notFound();
    return NextResponse.json({ ok: true });
  });
