import { db } from "@/lib/db";
import { revokeToken } from "@/lib/oauth";
import { oauthJson, preflight, readForm } from "@/lib/oauthHttp";

export const dynamic = "force-dynamic";

/** Token revocation (RFC 7009): ends the connection the token belongs to. Always 200. */
export async function POST(req: Request) {
  await revokeToken(db(), (await readForm(req)).get("token") ?? "");
  return oauthJson({});
}
export const OPTIONS = preflight;
