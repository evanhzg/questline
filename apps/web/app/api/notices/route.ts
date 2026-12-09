import { NextResponse } from "next/server";
import { z } from "zod";
import { asAccount } from "@questline/db";
import { readNotify } from "@questline/planner/notify";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

/** The notices not yet seen from the last hour, for the toasts. Empty when in-app is off. */
export const GET = () =>
  withAccount(async (accountId) => {
    const notices = await asAccount(db(), accountId, async (tx) => {
      const a = await tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { notify: true },
      });
      if (!readNotify(a.notify).inApp) return [];
      return tx.notice.findMany({
        where: { accountId, seenAt: null, createdAt: { gt: new Date(Date.now() - 3_600_000) } },
        orderBy: { createdAt: "asc" },
        take: 10,
        select: { id: true, kind: true, title: true, body: true },
      });
    });
    return NextResponse.json({ notices });
  });

/** Marks notices seen, so no other open page shows them again. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, z.object({ ids: z.array(z.string().max(64)).max(20) }));
    if ("error" in body) return body.error;
    await asAccount(db(), accountId, (tx) =>
      tx.notice.updateMany({
        where: { accountId, id: { in: body.data.ids }, seenAt: null },
        data: { seenAt: new Date() },
      }),
    );
    return NextResponse.json({ ok: true });
  });
