import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { planFeedFor } from "@/lib/planfeed";

export const dynamic = "force-dynamic";

/** The plan as a calendar, for a link made on /planner. Unknown tokens all look the same: 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const token = file.endsWith(".ics") ? file.slice(0, -4) : "";
  const ics = token.length >= 16 && token.length <= 100 ? await planFeedFor(db(), token) : null;
  if (!ics) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=300",
      "referrer-policy": "no-referrer",
    },
  });
}
