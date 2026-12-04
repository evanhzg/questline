import { cookies } from "next/headers";
import { verifySession } from "@questline/auth";
import { env } from "./env";

export const SESSION_COOKIE = "ql_session";

export async function currentAccountId(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySession(token, env("SESSION_SECRET"))?.accountId ?? null;
}
