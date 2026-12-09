import { NextResponse } from "next/server";
import { z } from "zod";
import { answerCheckIn, CheckInError } from "@questline/planner/checkin";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const input = z.object({
  outcome: z.enum(["done", "partly", "skipped"]),
  minutes: z.number().int().optional(),
  note: z.string().max(300).optional(),
});

/** How a block went. Settles it, then plans the rest again from now. */
export const POST = (req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (id.length > 64) return notFound();
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      const result = await answerCheckIn(db(), accountId, id, body.data);
      if (!result) return notFound();
      publish(accountId, "plan.changed", { day: result.plan.from });
      return NextResponse.json(result);
    } catch (e) {
      if (e instanceof CheckInError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
