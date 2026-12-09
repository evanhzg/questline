import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { AccountError, TOKEN_KINDS, createDevice, listDevices } from "@/lib/account";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await listDevices(db(), accountId)));

/** Makes a desktop-agent token. The token is in this answer only; it cannot be read back. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(
      req,
      z.object({ label: z.string(), kind: z.enum(TOKEN_KINDS).optional() }).strict(),
    );
    if ("error" in body) return body.error;
    try {
      const made = await createDevice(db(), accountId, body.data.label, body.data.kind);
      return NextResponse.json(made, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      if (e instanceof AccountError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
