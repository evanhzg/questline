import { NextResponse } from "next/server";
import { z } from "zod";
import { asAccount } from "@questline/db";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";

export const dynamic = "force-dynamic";

const sub = z.object({
  endpoint: z.url().max(1000).startsWith("https://"),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
  label: z.string().max(80).optional(),
});

/** Remembers this browser for Web Push. The same browser subscribing again updates its row. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, sub);
    if ("error" in body) return body.error;
    const { endpoint, keys, label } = body.data;
    await asAccount(db(), accountId, async (tx) => {
      // The endpoint is unique across accounts; a browser that signs in as someone else moves over.
      await tx.pushSubscription.deleteMany({ where: { accountId, endpoint } });
      await tx.pushSubscription.create({
        data: { accountId, endpoint, p256dh: keys.p256dh, auth: keys.auth, label: label ?? null },
      });
    });
    return NextResponse.json({ ok: true });
  });

export const DELETE = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, z.object({ endpoint: z.string().max(1000) }));
    if ("error" in body) return body.error;
    await asAccount(db(), accountId, (tx) =>
      tx.pushSubscription.deleteMany({ where: { accountId, endpoint: body.data.endpoint } }),
    );
    return NextResponse.json({ ok: true });
  });
