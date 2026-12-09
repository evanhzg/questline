import { NextResponse } from "next/server";
import { SettingsError } from "@questline/planner/settings";
import { saveSettings } from "@questline/planner/store";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { settingsInput } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** Saves how the packer spreads tasks: play hours and days, daily limits, breaks, mode (3.4.1). */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, settingsInput);
    if ("error" in body) return body.error;
    try {
      const settings = await saveSettings(db(), accountId, body.data);
      publish(accountId, "availability.changed", { what: "template" });
      return NextResponse.json({ settings });
    } catch (e) {
      if (e instanceof SettingsError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
