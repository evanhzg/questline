import { NextResponse } from "next/server";
import { z } from "zod";
import { AiSettingsError, EFFORTS, MODEL_KEYS, PROVIDERS, ROUTES, USAGE_KEYS } from "@questline/ai";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { loadAi, saveAi } from "@/lib/ai";
import { aiBudget } from "@/lib/budget";
import { publish } from "@/lib/realtime";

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
const jobName = z.enum(Object.keys(ROUTES) as [string, ...string[]]);
// Limits are checked against their bounds in @questline/ai; null puts them all back to the plan's.
const usage = z.partialRecord(z.enum(USAGE_KEYS as [string, ...string[]]), z.number()).nullable();
const input = z
  .object({
    providers: z.partialRecord(z.enum(PROVIDERS), z.boolean()),
    jobs: z.partialRecord(jobName, job),
    usage,
    askFirst: z.partialRecord(jobName, z.boolean()),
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
      const view = await saveAi(db(), accountId, body.data);
      if (body.data.usage !== undefined) {
        // A new limit can change the mode the budget chip shows.
        const b = await aiBudget(db(), accountId);
        publish(accountId, "ai.budget", {
          fiveHourPct: b.fiveHourPct ?? 0,
          weekPct: b.weekPct ?? 0,
          mode: b.mode,
        });
      }
      return NextResponse.json(view);
    } catch (e) {
      if (e instanceof AiSettingsError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
