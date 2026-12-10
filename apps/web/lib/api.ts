import { gunzipSync } from "node:zlib";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { currentAccountId } from "./session";

export const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
export const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

/** Runs a handler for the signed-in account, or answers 401. */
export async function withAccount(fn: (accountId: string) => Promise<Response>): Promise<Response> {
  const accountId = await currentAccountId();
  return accountId ? fn(accountId) : unauthorized();
}

/** The most a gzip body may unpack to: a recipe export part or a large recipe book fit well under it. */
export const MAX_UNPACKED = 64 * 1024 * 1024;

/** The request's JSON, unpacked first when it is sent gzip (Questline Link, 5.9: nginx takes 1 MB). */
export async function readJson(req: Request): Promise<unknown> {
  if (!/\bgzip\b/i.test(req.headers.get("content-encoding") ?? "")) return req.json();
  const packed = Buffer.from(await req.arrayBuffer());
  const text = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString("utf8");
  return JSON.parse(text);
}

export async function parseBody<T>(
  req: Request,
  schema: ZodType<T>,
): Promise<{ data: T } | { error: Response }> {
  let raw: unknown;
  try {
    raw = await readJson(req);
  } catch {
    return { error: NextResponse.json({ error: "invalid JSON" }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      error: NextResponse.json(
        { error: "invalid input", issues: parsed.error.issues },
        { status: 400 },
      ),
    };
  }
  return { data: parsed.data };
}
