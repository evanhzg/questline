import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAccount } from "@/lib/api";
import { listHistory } from "@/lib/tasks";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (_req: Request, { params }: Ctx) =>
  withAccount(async (accountId) =>
    NextResponse.json(await listHistory(db(), accountId, (await params).id)),
  );
