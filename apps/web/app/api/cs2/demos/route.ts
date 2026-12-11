import { NextResponse } from "next/server";
import { parseBody, unauthorized } from "@/lib/api";
import { steamIdOf } from "@/lib/cs2/account";
import { demoInput, recordDemo } from "@/lib/cs2/demos";
import { checkAccount, envSources } from "@/lib/cs2/ingest";
import { db } from "@/lib/db";
import { publish } from "@/lib/realtime";
import { desktopDevice } from "@/lib/usage";

export const dynamic = "force-dynamic";

/**
 * A CS2 demo's round events, from the desktop agent with its device token (6.2). The agent sends them
 * gzip; the demo itself stays on the member's PC.
 */
export async function POST(req: Request) {
  const device = await desktopDevice(db(), req.headers.get("authorization"));
  if (!device) return unauthorized();
  const body = await parseBody(req, demoInput);
  if ("error" in body) return body.error;
  const { accountId } = device;
  const src = envSources();
  let added = 0;
  const checkFaceit = src.faceitKey
    ? async () => {
        const steamId = await steamIdOf(db(), accountId);
        if (steamId) added += (await checkAccount(db(), accountId, steamId, src)).added;
      }
    : undefined;
  const out = await recordDemo(db(), accountId, device.id, body.data, checkFaceit);
  if (added || out.status === 201) publish(accountId, "cs2.changed", { added });
  return NextResponse.json(out.body, { status: out.status });
}
