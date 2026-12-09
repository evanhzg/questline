import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { InputError, setZone, zoneInput } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** Sets the zone the template's times are read in, such as "Europe/Paris". */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, zoneInput);
    if ("error" in body) return body.error;
    try {
      await setZone(db(), accountId, body.data.timezone);
    } catch (e) {
      if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
    publish(accountId, "availability.changed", { what: "zone" });
    return NextResponse.json({ ok: true });
  });
