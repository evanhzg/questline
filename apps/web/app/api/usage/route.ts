import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized, withAccount } from "@/lib/api";
import { accountForDevice, latestUsage, recordUsage, usageInput } from "@/lib/usage";

export const dynamic = "force-dynamic";

/** The status-line script posts here with a device token. */
export async function POST(req: Request) {
  const accountId = await accountForDevice(db(), req.headers.get("authorization"));
  if (!accountId) return unauthorized();
  const body = await parseBody(req, usageInput);
  if ("error" in body) return body.error;
  const result = await recordUsage(db(), accountId, body.data, "statusline");
  return NextResponse.json(result, { status: result.stored ? 201 : 200 });
}

/** The signed-in player's latest reading. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json((await latestUsage(db(), accountId)) ?? null));
