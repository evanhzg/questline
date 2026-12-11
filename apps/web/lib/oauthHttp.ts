import { NextResponse } from "next/server";
import { OAuthError } from "./oauth";

/**
 * The OAuth endpoints answer any origin (RFC 8414 metadata, a browser-based MCP client): they take no
 * cookies, only codes and tokens in the body, so no browser session can be used through them.
 */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
  "cache-control": "no-store",
};

export const oauthJson = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: CORS });

export const preflight = () => new NextResponse(null, { status: 204, headers: CORS });

export function oauthFailure(e: unknown) {
  if (e instanceof OAuthError)
    return oauthJson({ error: e.code, error_description: e.message }, e.status);
  throw e;
}

/** The token and revocation endpoints take a form (RFC 6749), and JSON from lenient clients. */
export async function readForm(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return new URLSearchParams(
      Object.entries(body).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
    );
  }
  return new URLSearchParams(await req.text());
}
