import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { loadFriends } from "@/lib/friends";

export const dynamic = "force-dynamic";

/** Your friends, what you share with each, and what they share with you (7.7). */
export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadFriends(db(), accountId)));
