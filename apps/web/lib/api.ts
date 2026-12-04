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

export async function parseBody<T>(
  req: Request,
  schema: ZodType<T>,
): Promise<{ data: T } | { error: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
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
