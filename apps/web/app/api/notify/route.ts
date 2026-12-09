import { NextResponse } from "next/server";
import { z } from "zod";
import { asAccount } from "@questline/db";
import { checkNotify, NotifyError, readNotify } from "@questline/planner/notify";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

const input = z.object({
  leadMin: z.number().int(),
  push: z.boolean(),
  inApp: z.boolean(),
  ntfy: z.object({ server: z.string().max(200), topic: z.string().max(80) }).nullable(),
});

/** The notification settings, how many devices take push, and the public key a browser subscribes with. */
export const GET = () =>
  withAccount(async (accountId) => {
    const [account, devices] = await asAccount(db(), accountId, (tx) =>
      Promise.all([
        tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { notify: true } }),
        tx.pushSubscription.count({ where: { accountId } }),
      ]),
    );
    return NextResponse.json({
      settings: readNotify(account.notify),
      devices,
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    });
  });

export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      const settings = checkNotify(body.data);
      await asAccount(db(), accountId, (tx) =>
        tx.account.update({ where: { id: accountId }, data: { notify: { ...settings } } }),
      );
      return NextResponse.json({ settings });
    } catch (e) {
      if (e instanceof NotifyError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
