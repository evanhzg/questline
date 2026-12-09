import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import {
  applyReading,
  decisionInput,
  dismissReading,
  gameParam,
  pendingReadings,
} from "@/lib/readings";

export const dynamic = "force-dynamic";

/**
 * Applies the ticked fields of a reading, or dismisses it. Answers with the readings still pending for
 * the game in `?game=` (MW4 by default).
 */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const game = gameParam(req);
    if (!game) return NextResponse.json({ error: "unknown game" }, { status: 400 });
    const body = await parseBody(req, decisionInput);
    if ("error" in body) return body.error;
    if (body.data.action === "apply") {
      const changed = await applyReading(db(), accountId, id, body.data.fields);
      if (!changed) return notFound();
      if (changed.length) publish(accountId, "progress.changed", { nodeId: changed[0]! });
    } else if (!(await dismissReading(db(), accountId, id))) {
      return notFound();
    }
    publish(accountId, "reading.changed", { readingId: id });
    return NextResponse.json(await pendingReadings(db(), accountId, game));
  });
