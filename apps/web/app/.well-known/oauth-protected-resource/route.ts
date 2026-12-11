import { protectedResourceMetadata } from "@/lib/oauth";
import { oauthJson, preflight } from "@/lib/oauthHttp";

export const dynamic = "force-dynamic";

/** Protected resource metadata (RFC 9728) for the MCP server at /mcp (7.6). */
export const GET = () => oauthJson(protectedResourceMetadata());
export const OPTIONS = preflight;
