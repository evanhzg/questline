import { NextResponse } from "next/server";
import { z } from "zod";
import { extendBlock, NowError } from "@questline/planner/now";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Gives the block under way 15 or 30 more minutes, then plans the rest again from now. */
export const POST = (req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (id.length > 64) return notFound();
    const body = await parseBody(req, z.object({ minutes: z.number().int() }));
    if ("error" in body) return body.error;
    try {
      const result = await extendBlock(db(), accountId, id, body.data.minutes);
      if (!result) return notFound();
      publish(accountId, "plan.changed", { day: result.plan.from });
      return NextResponse.json(result);
    } catch (e) {
      if (e instanceof NowError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
