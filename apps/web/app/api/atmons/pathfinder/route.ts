import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import {
  currentGamePack,
  goalInput,
  packKeyFromUrl,
  questRoute,
  setGoal,
} from "@/lib/atmons-route";
import { markStep } from "@/lib/mcquest";

export const dynamic = "force-dynamic";

const MAX_STEPS = 20;

/** The route toward the goal kept on the account, or toward `?goal=`, with its first steps. */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const pack = await currentGamePack(db(), gameKey);
    if (!pack) return notFound();
    const q = new URL(req.url).searchParams;
    const limit = Math.min(MAX_STEPS, Math.max(1, Number(q.get("limit")) || 6));
    return NextResponse.json(
      await questRoute(db(), accountId, pack, { goal: q.get("goal") ?? undefined, limit }),
    );
  });

/** Keeps a new goal: "all", "chapter:<id>" or "quest:<id>". */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const body = await parseBody(req, goalInput);
    if ("error" in body) return body.error;
    const pack = await currentGamePack(db(), gameKey);
    if (!pack || !(await setGoal(db(), accountId, pack, body.data.goal))) return notFound();
    return NextResponse.json(await questRoute(db(), accountId, pack, { limit: 6 }));
  });

const stepInput = z
  .object({ quest: z.string().regex(/^[0-9A-Fa-f]{16}$/), how: z.enum(["done", "skip"]) })
  .strict();

/** Marks a step of the route done, or sets it aside; the route comes back with the next steps. */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const gameKey = packKeyFromUrl(req.url);
    if (!gameKey) return NextResponse.json({ error: "unknown pack" }, { status: 400 });
    const body = await parseBody(req, stepInput);
    if ("error" in body) return body.error;
    const result = await markStep(
      db(),
      accountId,
      body.data.how,
      body.data.quest.toUpperCase(),
      gameKey,
    );
    if (!result) return notFound();
    if (result.nodeId) publish(accountId, "progress.changed", { nodeId: result.nodeId });
    const pack = await currentGamePack(db(), gameKey);
    return NextResponse.json(await questRoute(db(), accountId, pack!, { limit: 6 }));
  });
