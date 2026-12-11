import Link from "next/link";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";
import { loadAi } from "@/lib/ai";
import { loadAiPlans } from "@/lib/aiPlans";
import { loadAutonomy } from "@/lib/autonomy";
import { loadOwnAi } from "@/lib/ownAi";
import { asAccount } from "@questline/db";
import { loadAccount } from "@/lib/account";
import { langFrom } from "@/lib/i18n";
import { listLinks } from "@/lib/mclink";
import { AccountSettings } from "@/components/AccountSettings";
import { AiPlansSettings } from "@/components/AiPlansSettings";
import { AiSettings } from "@/components/AiSettings";
import { AiUsageSettings } from "@/components/AiUsageSettings";
import { AutonomySettings } from "@/components/AutonomySettings";
import { OwnAiSettings } from "@/components/OwnAiSettings";
import { ConnectedApps } from "@/components/ConnectedApps";
import { listConnections, resourceUrl } from "@/lib/oauth";
import { MinecraftLinks } from "@/components/MinecraftLinks";
import { ProfileSettings } from "@/components/ProfileSettings";
import { Cs2Settings } from "@/components/Cs2Settings";
import { loadCs2 } from "@/lib/cs2/ingest";
import { loadMyProfile } from "@/lib/profile";
import { PageHead } from "@/components/PageHead";
import { NotifySettings } from "@/components/NotifySettings";
import { PrefsSettings } from "@/components/PrefsSettings";
import { Shell } from "@/components/Shell";
import { ThemeToggle } from "@/components/ThemeToggle";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const { accountId, socketToken } = await signedIn();
  const [view, ai, plans, account, links, autonomy, own, me, connections, h] = await Promise.all([
    loadPrefs(db(), accountId),
    loadAi(db(), accountId),
    loadAiPlans(db(), accountId),
    loadAccount(db(), accountId),
    listLinks(db(), accountId),
    loadAutonomy(db(), accountId),
    loadOwnAi(db(), accountId),
    asAccount(db(), accountId, (tx) =>
      tx.account.findUniqueOrThrow({
        where: { id: accountId },
        select: { isOwner: true, steamId: true, activisionName: true },
      }),
    ),
    listConnections(db(), accountId),
    headers(),
  ]);
  const [profile, cs2] = await Promise.all([
    loadMyProfile(db(), accountId),
    loadCs2(db(), accountId),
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
        {/* The owner's AI is the owner's plans; a friend brings their own (7.5). */}
        {me.isOwner ? <AiSettings initial={ai} /> : <OwnAiSettings initial={own} />}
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
      {me.isOwner && (
        <>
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
        </>
      )}
      {/* 7.8: one place for who you are: profile, linked accounts, apps, devices, your data. */}
      <section id="account">
        <ProfileSettings
          initial={profile}
          steamId={me.steamId}
          activisionName={me.activisionName}
        />
        <div id="cs2">
          <Cs2Settings initial={cs2} />
        </div>
        <div id="minecraft">
          <MinecraftLinks initial={links} lang={lang} />
        </div>
        <ConnectedApps
          initial={connections.map((c) => ({
            ...c,
            createdAt: c.createdAt.toISOString(),
            lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
          }))}
          mcpUrl={resourceUrl()}
        />
        <AccountSettings initial={account} />
      </section>
    </Shell>
  );
}
