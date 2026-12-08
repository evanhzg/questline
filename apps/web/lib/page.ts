import { redirect } from "next/navigation";
import { signSession } from "@questline/auth";
import { env } from "./env";
import { currentAccountId } from "./session";

/** For a signed-in page: the account, and a short-lived token for the live-update socket. */
export async function signedIn() {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/login");
  // The session cookie itself stays httpOnly.
  return { accountId, socketToken: signSession(accountId, env("SESSION_SECRET"), 3600) };
}
