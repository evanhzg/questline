import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { listConnections } from "@/lib/oauth";

export const dynamic = "force-dynamic";

/** Apps connected to this account with OAuth, such as the Claude app (7.6). */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await listConnections(db(), accountId)));
