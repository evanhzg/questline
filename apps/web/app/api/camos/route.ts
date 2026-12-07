import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { addCount, camoInput, camoState, setCamo } from "@/lib/camos";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await camoState(db(), accountId)));

export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, camoInput);
    if ("error" in body) return body.error;
    const ids =
      "done" in body.data
        ? await setCamo(db(), accountId, body.data)
        : await addCount(db(), accountId, body.data);
    if (!ids) return notFound();
    // One signal is enough: screens refetch the whole camo state.
    publish(accountId, "progress.changed", { nodeId: ids[0]! });
    return NextResponse.json(await camoState(db(), accountId));
  });
