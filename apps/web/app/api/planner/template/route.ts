import { NextResponse } from "next/server";
import { WindowError } from "@questline/planner";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { InputError, saveTemplate, templateInput } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** Replaces the weekly template: seven days of windows, Monday first, and optionally the time zone. */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, templateInput);
    if ("error" in body) return body.error;
    try {
      await saveTemplate(db(), accountId, body.data.days, body.data.timezone);
    } catch (e) {
      if (e instanceof WindowError || e instanceof InputError) {
        return NextResponse.json({ error: e.message }, { status: 400 });
      }
      throw e;
    }
    publish(accountId, "availability.changed", { what: "template" });
    return NextResponse.json({ ok: true });
  });
