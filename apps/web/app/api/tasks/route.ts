import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { createTask, createTaskInput, listTasks } from "@/lib/tasks";

export const dynamic = "force-dynamic";

export const GET = (req: Request) =>
  withAccount(async (accountId) => {
    const status = new URL(req.url).searchParams.get("status") ?? undefined;
    return NextResponse.json(await listTasks(db(), accountId, status));
  });

export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, createTaskInput);
    if ("error" in body) return body.error;
    const task = await createTask(db(), accountId, body.data);
    publish(accountId, "task.changed", { taskId: task.id });
    return NextResponse.json(task, { status: 201 });
  });
