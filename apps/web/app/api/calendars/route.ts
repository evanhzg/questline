import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { addFeed, feedInput, listFeeds } from "@/lib/planner";

export const dynamic = "force-dynamic";

/** The calendars the account reads, links hidden. */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json({ feeds: await listFeeds(db(), accountId) }));

/** Adds an ICS link. It is read first: a link that gives no calendar is not kept. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, feedInput);
    if ("error" in body) return body.error;
    const result = await addFeed(db(), accountId, body.data);
    if ("error" in result) return NextResponse.json(result, { status: 400 });
    publish(accountId, "availability.changed", { what: "calendars" });
    return NextResponse.json(result, { status: 201 });
  });
