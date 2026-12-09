import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { refreshFeeds, refreshInput } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** Reads calendars again: `{ id }` for one, `{ stale: true }` for those over an hour old, `{}` for all. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, refreshInput);
    if ("error" in body) return body.error;
    const read = await refreshFeeds(db(), accountId, body.data);
    if (read) publish(accountId, "availability.changed", { what: "calendars" });
    return NextResponse.json({ read });
  });
