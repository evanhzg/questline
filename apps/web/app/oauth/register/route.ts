import { registerClient } from "@/lib/oauth";
import { oauthFailure, oauthJson, preflight } from "@/lib/oauthHttp";

export const dynamic = "force-dynamic";

/** Dynamic client registration (RFC 7591), for clients that do not use a metadata document. */
export async function POST(req: Request) {
  try {
    const {
      clientId: _id,
      name: _n,
      redirectUris: _r,
      ...out
    } = registerClient(await req.json().catch(() => null));
    return oauthJson(out, 201);
  } catch (e) {
    return oauthFailure(e);
  }
}
export const OPTIONS = preflight;
