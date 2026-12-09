import { NextResponse } from "next/server";
import { isDay, WindowError } from "@questline/planner";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { clearDay, dayInput, InputError, saveDay } from "@/lib/planner";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ day: string }> };

/** Gives one date its own windows, replacing the template's. No windows: busy all day. */
export const PUT = (req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { day } = await params;
    if (!isDay(day)) return notFound();
    const body = await parseBody(req, dayInput);
    if ("error" in body) return body.error;
    try {
      await saveDay(db(), accountId, day, body.data.windows, body.data.note);
    } catch (e) {
      if (e instanceof WindowError || e instanceof InputError) {
        return NextResponse.json({ error: e.message }, { status: 400 });
      }
      throw e;
    }
    publish(accountId, "availability.changed", { what: "day", day });
    return NextResponse.json({ ok: true });
  });

/** Puts the date back on the template. */
export const DELETE = (_req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { day } = await params;
    if (!(await clearDay(db(), accountId, day))) return notFound();
    publish(accountId, "availability.changed", { what: "day", day });
    return NextResponse.json({ ok: true });
  });
