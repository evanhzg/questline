import { db } from "@/lib/db";
import { token } from "@/lib/oauth";
import { oauthFailure, oauthJson, preflight, readForm } from "@/lib/oauthHttp";

export const dynamic = "force-dynamic";

/** The token endpoint: an authorization code or a refresh token for new tokens (7.6). */
export async function POST(req: Request) {
  try {
    return oauthJson(await token(db(), await readForm(req)));
  } catch (e) {
    return oauthFailure(e);
  }
}
export const OPTIONS = preflight;
