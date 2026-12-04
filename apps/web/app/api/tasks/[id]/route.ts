import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notFound, parseBody, withAccount } from "@/lib/api";
import { publish } from "@/lib/realtime";
import { deleteTask, updateTask, updateTaskInput } from "@/lib/tasks";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = (req: Request, { params }: Ctx) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    const body = await parseBody(req, updateTaskInput);
    if ("error" in body) return body.error;
    const task = await updateTask(db(), accountId, id, body.data);
    if (!task) return notFound();
    publish(accountId, "task.changed", { taskId: id });
    return NextResponse.json(task);
  });

export const DELETE = (_req: Request, { params }: Ctx) =>
  withAccount(async (accountId) => {
    const { id } = await params;
    if (!(await deleteTask(db(), accountId, id))) return notFound();
    publish(accountId, "task.changed", { taskId: id, deleted: true });
    return new Response(null, { status: 204 });
  });
