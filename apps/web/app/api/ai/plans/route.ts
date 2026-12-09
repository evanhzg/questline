import { NextResponse } from "next/server";
import { z } from "zod";
import { AiSettingsError, PROVIDERS } from "@questline/ai";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { loadAiPlans, saveAiPlans } from "@/lib/aiPlans";

export const dynamic = "force-dynamic";

// A change names only what it changes; the values are checked in @questline/ai.
const entry = z
  .object({
    plan: z.string(),
    renewsOn: z.string().nullable(),
    cycle: z.enum(["month", "year"]).nullable(),
    limits: z.string(),
  })
  .partial()
  .strict();
const input = z.partialRecord(z.enum(PROVIDERS), entry).refine((o) => Object.keys(o).length > 0);

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadAiPlans(db(), accountId)));

export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      return NextResponse.json(await saveAiPlans(db(), accountId, body.data));
    } catch (e) {
      if (e instanceof AiSettingsError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
