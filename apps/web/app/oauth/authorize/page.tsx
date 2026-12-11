import { redirect } from "next/navigation";
import { asAccount } from "@questline/db";
import { ThemeToggle } from "@/components/ThemeToggle";
import { db } from "@/lib/db";
import {
  AuthorizePageError,
  callbackUrl,
  consentTicket,
  OAuthError,
  readAuthorize,
  READ_SCOPE,
} from "@/lib/oauth";
import { currentAccountId } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * The consent screen (7.6): an app such as the Claude app asks to reach this account through the MCP
 * server. Signed out, the person signs in with Steam first and comes back here.
 */
export default async function Authorize({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  const accountId = await currentAccountId();
  if (!accountId) redirect(`/api/auth/steam?next=${encodeURIComponent(`/oauth/authorize?${q}`)}`);

  let request;
  try {
    request = await readAuthorize(q);
  } catch (e) {
    if (e instanceof OAuthError && e.redirectUri)
      redirect(
        callbackUrl(e.redirectUri, {
          error: e.code,
          error_description: e.message,
          state: e.state,
        }),
      );
    const message = e instanceof AuthorizePageError ? e.message : "This request is not valid.";
    return (
      <main className="gate">
        <div className="gate-form">
          <p className="kicker">Connect an app</p>
          <h1>Not this time</h1>
          <p className="error" role="alert">
            {message}
          </p>
        </div>
      </main>
    );
  }

  const me = await asAccount(db(), accountId, (tx) =>
    tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } }),
  );
  const host = new URL(request.redirectUri).host;
  const writes = request.scope !== READ_SCOPE;
  return (
    <main className="gate">
      <ThemeToggle className="gate-theme" />
      <div className="gate-art">
        <span className="seal" role="img" aria-label="Questline compass" />
      </div>
      <form className="gate-form consent" method="post" action="/oauth/authorize/decide">
        <p className="kicker">Connect an app</p>
        <h1>
          Allow <em>{request.client.name}</em>?
        </h1>
        <ul className="consent-list">
          <li>
            <span aria-hidden="true">👁</span> Read your quests, plans, progress and history
          </li>
          {writes && (
            <li>
              <span aria-hidden="true">✎</span> Suggest changes, applied by your AI autonomy levels
            </li>
          )}
          <li>
            <span aria-hidden="true">↩</span> Returns to <b>{host}</b>
          </li>
        </ul>
        <p className="help">As {me.displayName}. Disconnect it any time in Settings, Account.</p>
        <input type="hidden" name="ticket" value={consentTicket(accountId, q)} />
        <div className="row">
          <button className="btn" name="decision" value="allow">
            Allow
          </button>
          <button className="btn ghost" name="decision" value="deny">
            Deny
          </button>
        </div>
      </form>
    </main>
  );
}
