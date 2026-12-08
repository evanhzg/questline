import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { gta6Input, gta6State, setGta6 } from "@/lib/gta6";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await gta6State(db(), accountId)));

export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, gta6Input);
    if ("error" in body) return body.error;
    const id = await setGta6(db(), accountId, body.data);
    if (!id) return notFound();
    // One signal is enough: screens refetch the whole state.
    publish(accountId, "progress.changed", { nodeId: id });
    return NextResponse.json(await gta6State(db(), accountId));
  });
