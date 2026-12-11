import Link from "next/link";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";
import { loadAi } from "@/lib/ai";
import { loadAiPlans } from "@/lib/aiPlans";
import { loadAutonomy } from "@/lib/autonomy";
import { loadAccount } from "@/lib/account";
import { langFrom } from "@/lib/i18n";
import { listLinks } from "@/lib/mclink";
import { AccountSettings } from "@/components/AccountSettings";
import { AiPlansSettings } from "@/components/AiPlansSettings";
import { AiSettings } from "@/components/AiSettings";
import { AiUsageSettings } from "@/components/AiUsageSettings";
import { AutonomySettings } from "@/components/AutonomySettings";
import { MinecraftLinks } from "@/components/MinecraftLinks";
import { PageHead } from "@/components/PageHead";
import { NotifySettings } from "@/components/NotifySettings";
import { PrefsSettings } from "@/components/PrefsSettings";
import { Shell } from "@/components/Shell";
import { ThemeToggle } from "@/components/ThemeToggle";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const { accountId, socketToken } = await signedIn();
  const [view, ai, plans, account, links, autonomy, h] = await Promise.all([
    loadPrefs(db(), accountId),
    loadAi(db(), accountId),
    loadAiPlans(db(), accountId),
    loadAccount(db(), accountId),
    listLinks(db(), accountId),
    loadAutonomy(db(), accountId),
    headers(),
  ]);
  const lang = langFrom(h.get("accept-language"));
  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Per account" title="Your" accent="settings" />
      <div className="section-head">
        <h2>
          <em>Appearance</em>
        </h2>
      </div>
      <div className="setting">
        <span>
          <b>Theme</b>
          <small>Moss or parchment, kept on your account.</small>
        </span>
        <ThemeToggle />
      </div>
      <PrefsSettings initial={view} />
      {/* A phone has no rail, so sign out lives here too. */}
      <div className="setting">
        <span>
          <b>Session</b>
          <small>Signed in with Steam.</small>
        </span>
        <form action="/api/auth/logout" method="post">
          <button className="btn ghost">Sign out</button>
        </form>
      </div>
      <section>
        <div className="section-head">
          <h2>
            <em>Notifications</em>
          </h2>
        </div>
        <NotifySettings />
      </section>
      <section>
        <div className="section-head">
          <h2>
            <em>AI</em>
          </h2>
        </div>
        <AiSettings initial={ai} />
      </section>
      <section id="autonomy">
        <div className="section-head">
          <h2>
            <em>AI autonomy</em>
          </h2>
          <Link href="/ledger">Ledger dashboard →</Link>
        </div>
        <AutonomySettings initial={autonomy} />
      </section>
      <section id="ai-usage">
        <div className="section-head">
          <h2>
            <em>AI usage</em>
          </h2>
        </div>
        <AiUsageSettings initial={ai} />
      </section>
      <section id="ai-plans">
        <div className="section-head">
          <h2>
            <em>AI subscriptions</em>
          </h2>
        </div>
        <AiPlansSettings initial={plans} />
      </section>
      <section id="minecraft">
        <MinecraftLinks initial={links} lang={lang} />
      </section>
      <section id="account">
        <AccountSettings initial={account} />
      </section>
    </Shell>
  );
}
