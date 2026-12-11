import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { callbackUrl, issueCode, OAuthError, readAuthorize, readTicket } from "@/lib/oauth";
import { currentAccountId } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Allow or Deny on the consent screen: back to the app with a code, or with access_denied. */
export async function POST(req: Request) {
  const accountId = await currentAccountId();
  const form = await req.formData();
  const q = accountId ? readTicket(String(form.get("ticket") ?? ""), accountId) : null;
  if (!accountId || !q)
    return new NextResponse("This consent screen expired. Start again from the app.", {
      status: 400,
    });
  try {
    const r = await readAuthorize(q);
    if (form.get("decision") !== "allow")
      return NextResponse.redirect(
        callbackUrl(r.redirectUri, { error: "access_denied", state: r.state }),
        303,
      );
    const code = await issueCode(db(), accountId, r);
    return NextResponse.redirect(callbackUrl(r.redirectUri, { code, state: r.state }), 303);
  } catch (e) {
    if (e instanceof OAuthError && e.redirectUri)
      return NextResponse.redirect(
        callbackUrl(e.redirectUri, { error: e.code, error_description: e.message, state: e.state }),
        303,
      );
    const message = e instanceof Error ? e.message : "This request is not valid.";
    return new NextResponse(message, { status: 400 });
  }
}
