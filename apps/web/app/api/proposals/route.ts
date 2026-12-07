import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { pendingProposals } from "@/lib/proposals";

export const dynamic = "force-dynamic";

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await pendingProposals(db(), accountId)));
