import { NextResponse } from "next/server";
import { z } from "zod";
import { AiSettingsError, EFFORTS, MODEL_KEYS, PROVIDERS, ROUTES } from "@questline/ai";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { loadAi, saveAi } from "@/lib/ai";

export const dynamic = "force-dynamic";

// A change names only what it changes; a job set to null goes back to the plan's table.
const job = z
  .object({
    off: z.boolean(),
    model: z.enum(MODEL_KEYS).nullable(),
    effort: z.enum(EFFORTS).nullable(),
  })
  .partial()
  .strict()
  .nullable();
const input = z
  .object({
    providers: z.partialRecord(z.enum(PROVIDERS), z.boolean()),
    jobs: z.partialRecord(z.enum(Object.keys(ROUTES) as [string, ...string[]]), job),
  })
  .partial()
  .strict();

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadAi(db(), accountId)));

export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      return NextResponse.json(await saveAi(db(), accountId, body.data));
    } catch (e) {
      if (e instanceof AiSettingsError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
