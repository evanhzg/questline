import { authorizationServerMetadata } from "@/lib/oauth";
import { oauthJson, preflight } from "@/lib/oauthHttp";

export const dynamic = "force-dynamic";

/** Authorization server metadata (RFC 8414) (7.6). */
export const GET = () => oauthJson(authorizationServerMetadata());
export const OPTIONS = preflight;
