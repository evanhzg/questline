import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { loadLedger, parseLedgerWindow } from "@/lib/ledger";

export const dynamic = "force-dynamic";

/** AI ledger dashboard summary (7.4) for `?days=7|30|90` (default 30). */
export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const days = parseLedgerWindow(new URL(req.url).searchParams.get("days"));
    return NextResponse.json(await loadLedger(db(), accountId, days));
  });
