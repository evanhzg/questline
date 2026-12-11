import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { loadCs2 } from "@/lib/cs2/ingest";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Your CS2 links and newest matches (6.1). */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadCs2(db(), accountId)));
