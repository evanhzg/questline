import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CLOCKS,
  DATE_ORDERS,
  LANGUAGES,
  GAMES,
  PrefsError,
  START_PAGES,
  THEMES,
} from "@questline/planner/prefs";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { loadPrefs, PrefsErrorZone, savePrefs } from "@/lib/prefs";
import { publish } from "@/lib/realtime";

export const dynamic = "force-dynamic";

// Every field is optional: a change names only what it changes.
const input = z
  .object({
    theme: z.enum(THEMES),
    startPage: z.enum(START_PAGES.map((p) => p.href) as [string, ...string[]]),
    hiddenGames: z
      .array(z.enum(GAMES.map((g) => g.key) as [string, ...string[]]))
      .max(GAMES.length),
    clock: z.enum(CLOCKS),
    dateOrder: z.enum(DATE_ORDERS),
    language: z.enum(LANGUAGES.map((l) => l.key) as [string, ...string[]]),
    showOnline: z.boolean(),
    timezone: z.string().max(64).nullable(),
  })
  .partial()
  .strict();

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadPrefs(db(), accountId)));

export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    try {
      const saved = await savePrefs(db(), accountId, body.data as Parameters<typeof savePrefs>[2]);
      // A zone change moves the planner's windows; other open pages look again.
      if (body.data.timezone !== undefined)
        publish(accountId, "availability.changed", { what: "zone" });
      return NextResponse.json(saved);
    } catch (e) {
      if (e instanceof PrefsError || e instanceof PrefsErrorZone)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  });
