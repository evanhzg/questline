import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, unauthorized, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { gameParam, pendingReadings, readingInput, recordReading } from "@/lib/readings";
import { currentAccountId } from "@/lib/session";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * The text read on a game screen: from the desktop agent, with its device token, or from the signed-in
 * player's browser, which reads GTA 6 screenshots on the device.
 */
export async function POST(req: Request) {
  const auth = req.headers.get("authorization");
  const device = auth ? await desktopDevice(db(), auth) : null;
  const accountId = device?.accountId ?? (auth ? null : await currentAccountId());
  if (!accountId) return unauthorized();
  const body = await parseBody(req, readingInput);
  if ("error" in body) return body.error;
  const result = await recordReading(db(), accountId, device?.id ?? null, body.data);
  if ("skipped" in result) return NextResponse.json(result, { status: 200 });
  if (result.created) publish(accountId, "reading.changed", { readingId: result.id });
  return NextResponse.json(result, { status: result.created ? 201 : 200 });
}

/** The signed-in player's readings for one game (MW4 by default) waiting for a decision. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const game = gameParam(req);
    if (!game) return NextResponse.json({ error: "unknown game" }, { status: 400 });
    return NextResponse.json(await pendingReadings(db(), accountId, game));
  });
