import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { pendingReadings, readingInput, recordReading } from "@/lib/readings";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/** The desktop agent posts the text it read on a game screen, with its device token. */
export async function POST(req: Request) {
  const device = await desktopDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const body = await parseBody(req, readingInput);
  if ("error" in body) return body.error;
  const result = await recordReading(db(), device.accountId, device.id, body.data);
  if ("skipped" in result) return NextResponse.json(result, { status: 200 });
  if (result.created) publish(device.accountId, "reading.changed", { readingId: result.id });
  return NextResponse.json(result, { status: result.created ? 201 : 200 });
}

/** The signed-in player's readings waiting for a decision. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await pendingReadings(db(), accountId)));
