import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { addComment, commentInput, listComments } from "@/lib/tasks";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (_req: Request, { params }: Ctx) =>
  withAccount(async (accountId) =>
    NextResponse.json(await listComments(db(), accountId, (await params).id)),
  );

export const POST = (req: Request, { params }: Ctx) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, commentInput);
    if ("error" in body) return body.error;
    const comment = await addComment(db(), accountId, id, body.data.body);
    if (!comment) return notFound();
    publish(accountId, "task.changed", { taskId: id });
    return NextResponse.json(comment, { status: 201 });
  });
