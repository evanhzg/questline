import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { removeFeed, renameFeed } from "@/lib/planner";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const renameInput = z.object({ name: z.string().trim().min(1).max(60) }).strict();

export const PATCH = (req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, renameInput);
    if ("error" in body) return body.error;
    if (!(await renameFeed(db(), accountId, id, body.data.name))) return notFound();
    publish(accountId, "availability.changed", { what: "calendars" });
    return NextResponse.json({ ok: true });
  });

/** Stops reading the calendar and removes its events. */
export const DELETE = (_req: Request, { params }: Params) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (!(await removeFeed(db(), accountId, id))) return notFound();
    publish(accountId, "availability.changed", { what: "calendars" });
    return NextResponse.json({ ok: true });
  });
